-- Regular parties (customers and suppliers) uploaded from the ERP: only the name and marka.
CREATE TABLE "parties" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "marka" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "parties_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "parties_business_id_name_key_key" ON "parties"("business_id", "name_key");
ALTER TABLE "parties" ADD CONSTRAINT "parties_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The party a visitor picked on the QR form. Deleting the party keeps the visit.
ALTER TABLE "visits" ADD COLUMN "party_id" UUID;
ALTER TABLE "visits" ADD CONSTRAINT "visits_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Members who manage premises also get the new Parties page. Safe to run more than once.
UPDATE "users"
SET "modules" = array_append("modules", 'parties')
WHERE 'premises' = ANY("modules") AND NOT ('parties' = ANY("modules"));
