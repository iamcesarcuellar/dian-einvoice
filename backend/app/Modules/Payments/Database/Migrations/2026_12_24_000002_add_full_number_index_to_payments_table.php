<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Two receipts of a company never have the same full number, the prefix and the number together. The
 * index on company_id, number_template_id and number does not keep that: another numbering can make
 * the same one, with the same prefix or with another, as RC with 11 and RC1 with 1 both make RC11.
 * This only adds the index, so it fails on a database where a full number is already repeated; the
 * changelog gives the query that finds one.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('payments', function (Blueprint $table) {
            $table->unique(['company_id', 'full_number'], 'payments_full_number_unique');
        });
    }

    public function down(): void
    {
        Schema::table('payments', function (Blueprint $table) {
            $table->dropUnique('payments_full_number_unique');
        });
    }
};
