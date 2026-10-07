"use client";

import { DocumentsTable } from "@/components/admin/DocumentsTable";

export type { DocumentBatch } from "@/components/admin/DocumentsTable";

/** Lead and global document views share the same table and processing controls. */
export const LeadDocuments = DocumentsTable;
