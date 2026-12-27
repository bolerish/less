import { db } from "~shared/lib/db";

import type { HiddenElementRecord } from "./schema";

export function getRecordsByPage(
  origin: string,
  path: string,
  search: string,
): Promise<HiddenElementRecord[]> {
  return db.records
    .where("[pageContext.origin+pageContext.path+pageContext.search]")
    .equals([origin, path, search])
    .toArray();
}

export function getRecordsBySiteLayout(origin: string): Promise<HiddenElementRecord[]> {
  return db.records.where({ scope: "site-layout", "pageContext.origin": origin }).toArray();
}

export async function getRecord(id: string): Promise<HiddenElementRecord | undefined> {
  return db.records.get(id);
}

export async function addRecord(record: HiddenElementRecord): Promise<void> {
  await db.records.add(record);
}

export async function deleteRecord(id: string): Promise<void> {
  await db.records.delete(id);
}
