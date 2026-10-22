import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "filters test leads before search, count, sort and pagination past 2,000 rows",
  () => {
    const output = migrationSql(`BEGIN;
      ${readFileSync("supabase/migrations/20261007170000_shared_document_inventory.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013180000_ai_testing_foundations.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013233000_admin_leads_page.sql", "utf8")}
      INSERT INTO public.leads(product,source,name,email,mobile,consent,tax_year)
      SELECT 'other','fixture','Customer '||lpad(i::text,4,'0'),
        'real-'||i||'@example.invalid','test-real-'||i,true,'2025/26'
      FROM generate_series(1,2005) i;
      INSERT INTO public.leads(product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
      SELECT 'other','admin_test','Fixture '||lpad(i::text,4,'0'),
        'test-'||i||'@example.invalid','test-only-'||i,false,'admin_test','2025/26',true
      FROM generate_series(1,20) i;
      SELECT (public.list_admin_leads_page(false,'','name',false,1999,10)->>'total')::integer=2005;
      SELECT jsonb_array_length(public.list_admin_leads_page(false,'','name',false,1999,10)->'rows')=6;
      SELECT (public.list_admin_leads_page(false,'Fixture','created_at',true,0,50)->>'total')::integer=0;
      SELECT (public.list_admin_leads_page(true,'Fixture','name',false,0,50)->>'total')::integer=20;
      SELECT (public.list_admin_leads_page(true,'Fixture','name',false,0,1)->'rows'->0->>'name')='Fixture 0001';
      SELECT NOT has_function_privilege('anon',
        'public.list_admin_leads_page(boolean,text,text,boolean,integer,integer)','execute');
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.list_admin_leads_page(false,'','is_test',true,0,50);
          RAISE EXCEPTION 'unsafe sort accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      END $probe$;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(6);
  },
);
