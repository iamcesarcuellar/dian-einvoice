<?php

namespace App\Modules\Billing\Http\Requests;

use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Support\Translation;
use BackedEnum;
use DateTimeInterface;
use Illuminate\Database\Eloquent\Builder as EloquentBuilder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * Creates (POST) or updates (PATCH, partial) a numbering range. The technical key is write-only:
 * leave it out to keep the stored one.
 */
final class NumberTemplateRequest extends FormRequest
{
    private const int MAX_NUMBER = 9_999_999_999;

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        $required = $this->template() === null ? ['required'] : ['sometimes', 'required'];

        return [
            'document_type' => [...$required, Rule::enum(NumberingType::class)],
            'prefix' => ['nullable', 'string', 'regex:/^[A-Z0-9]{1,4}$/'],
            'from_number' => [...$required, 'integer', 'min:0', 'max:'.self::MAX_NUMBER],
            'to_number' => [...$required, 'integer', 'min:0', 'max:'.self::MAX_NUMBER],
            'next_number' => [...$required, 'integer', 'min:0', 'max:'.self::MAX_NUMBER],
            'resolution_number' => ['nullable', 'string', 'max:30'],
            'resolution_date' => ['nullable', 'date_format:Y-m-d'],
            'valid_from' => ['nullable', 'date_format:Y-m-d'],
            'valid_to' => ['nullable', 'date_format:Y-m-d'],
            'technical_key' => ['nullable', 'string', 'regex:/^[A-Za-z0-9]{8,128}$/'],
            'is_default' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
        ];
    }

    /**
     * Rules across fields, checked on the values the range will have after this request.
     *
     * @return list<callable(Validator): void>
     */
    public function after(): array
    {
        return [function (Validator $validator): void {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $errors = $validator->errors();
            $type = NumberingType::from($this->resultingString('document_type'));
            $from = $this->resultingInt('from_number');
            $to = $this->resultingInt('to_number');
            $next = $this->resultingInt('next_number');

            if ($from > $to) {
                $errors->add('to_number', __('billing::validation.numbering.range_order'));
            } elseif ($next < $from || $next > $to) {
                $errors->add('next_number', __('billing::validation.numbering.next_outside'));
            } elseif ($this->movesNextNumber($type, $next) && ($unused = $this->firstUnused($type, $next)) !== $next) {
                $number = $this->resultingString('prefix').$next;
                $errors->add('next_number', $unused > $to
                    ? __('billing::validation.numbering.next_used_last', ['number' => $number])
                    : __('billing::validation.numbering.next_used', ['number' => $number, 'unused' => $unused]));
            }

            $validFrom = $this->resulting('valid_from');
            $validTo = $this->resulting('valid_to');

            if (filled($validFrom) && filled($validTo) && $validFrom >= $validTo) {
                $errors->add('valid_to', __('billing::validation.numbering.validity_order'));
            }

            $resolutionDate = $this->resulting('resolution_date');

            if (filled($resolutionDate) && filled($validFrom) && $resolutionDate > $validFrom) {
                $errors->add('resolution_date', __('billing::validation.numbering.resolution_after'));
            }

            if ($type->requiresResolution()) {
                foreach (['resolution_number', 'resolution_date', 'valid_from', 'valid_to'] as $key) {
                    if (blank($this->resulting($key))) {
                        $errors->add($key, __("billing::validation.numbering.required.{$key}"));
                    }
                }

                if (! $this->hasTechnicalKey()) {
                    $errors->add('technical_key', __('billing::validation.numbering.technical_key'));
                }
            }

            if ($from <= $to && ($overlap = $this->overlappingTemplate($type, $from, $to)) !== null) {
                $errors->add('from_number', __('billing::validation.numbering.overlap', [
                    'prefix' => $overlap->prefix ?? '',
                    'from' => $overlap->from_number,
                    'to' => $overlap->to_number,
                ]));
            }
        }];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return Translation::lines('billing::validation.messages.numbering');
    }

    /**
     * @return array<string, string>
     */
    public function attributes(): array
    {
        return Translation::lines('billing::validation.attributes.numbering');
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('prefix'))) {
            $this->merge(['prefix' => Str::upper(trim($this->input('prefix'))) ?: null]);
        }

        // A new range starts at its first number unless told otherwise.
        if ($this->template() === null && ! $this->has('next_number') && $this->has('from_number')) {
            $this->merge(['next_number' => $this->input('from_number')]);
        }
    }

    /** The value after this request as text; empty when it has none. */
    private function resultingString(string $key): string
    {
        $value = $this->resulting($key);

        return is_scalar($value) ? (string) $value : '';
    }

    /** The value after this request as a whole number; 0 when it has none. */
    private function resultingInt(string $key): int
    {
        $value = $this->resulting($key);

        return is_numeric($value) ? (int) $value : 0;
    }

    /** The value after this request: the one sent, or else the stored one. */
    private function resulting(string $key): mixed
    {
        if ($this->exists($key)) {
            return $this->input($key);
        }

        $value = $this->template()?->getAttribute($key);

        return match (true) {
            $value instanceof BackedEnum => $value->value,
            $value instanceof DateTimeInterface => $value->format('Y-m-d'),
            default => $value,
        };
    }

    private function hasTechnicalKey(): bool
    {
        return $this->exists('technical_key')
            ? filled($this->input('technical_key'))
            : filled($this->template()?->technical_key);
    }

    /**
     * Whether the request says which number comes next: it creates the range, or changes its document type, its prefix or
     * its next number. Any other change leaves the range where it was, at a used number or not.
     */
    private function movesNextNumber(NumberingType $type, int $next): bool
    {
        $stored = $this->template();

        return $stored === null
            || $stored->document_type !== $type
            || ($stored->prefix ?? '') !== $this->resultingString('prefix')
            || $stored->next_number !== $next;
    }

    /**
     * The first number from this one on that no document of the company has with this type and the prefix the range will
     * have: this one, unless it is used. A document without a prefix keeps an empty one.
     */
    private function firstUnused(NumberingType $type, int $number): int
    {
        $documents = fn (): EloquentBuilder => Document::query()->where('type', $type->value)->where('prefix', $this->resultingString('prefix'));

        if (! $documents()->where('number', $number)->exists()) {
            return $number;
        }

        // The last of the used numbers in a row that start at this one: no document has the next.
        $last = $documents()
            ->where('number', '>=', $number)
            ->whereNotExists(fn (QueryBuilder $query) => $query
                ->from('documents', 'following')
                ->whereColumn('following.company_id', 'documents.company_id')
                ->whereColumn('following.type', 'documents.type')
                ->whereColumn('following.prefix', 'documents.prefix')
                ->whereRaw('following.number = documents.number + 1'))
            ->orderBy('number')
            ->firstOrFail(['number']);

        return (int) $last->number + 1;
    }

    /** Another range of the same document type and prefix that shares numbers with this one. */
    private function overlappingTemplate(NumberingType $type, int $from, int $to): ?NumberTemplate
    {
        $prefix = $this->resulting('prefix');

        return NumberTemplate::query()
            ->where('document_type', $type)
            ->when(
                $prefix === null,
                fn ($query) => $query->whereNull('prefix'),
                fn ($query) => $query->where('prefix', $prefix),
            )
            ->when($this->template(), fn ($query, NumberTemplate $template) => $query->whereKeyNot($template->getKey()))
            ->where('from_number', '<=', $to)
            ->where('to_number', '>=', $from)
            ->first();
    }

    private function template(): ?NumberTemplate
    {
        return $this->route('numberTemplate');
    }
}
