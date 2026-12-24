<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Two documents of a company with the same type never have the same full number, which is the prefix and the number
 * together: A with 123 and A1 with 23 both make A123, and the index on the prefix and the number lets both in. Drafts have
 * no number, so they never collide. This only adds the index, so it fails on a database where a full number is already
 * repeated; the changelog gives the query that finds one.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('documents', function (Blueprint $table): void {
            $table->unique(['company_id', 'type', 'full_number'], 'documents_full_number_unique');
        });
    }

    public function down(): void
    {
        Schema::table('documents', function (Blueprint $table): void {
            $table->dropUnique('documents_full_number_unique');
        });
    }
};
