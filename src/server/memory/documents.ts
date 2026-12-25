import type { Value } from "../data/db.ts";
import type { Author, Doc } from "../data/model.ts";
import { type Save, UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";

/** The same text with some passages changed. */
function patched({ id, title, body }: Doc, changes: { old: string; new: string }[]): string {
  return changes.reduce((text, change) => {
    const times = text.split(change.old).length - 1;
    if (times !== 1) throw new UserError(`"${title}" [document ${id}]: the passage "${change.old.slice(0, 80)}" is there ${times} times. Copy it exactly, long enough to be found once.`);
    return text.replace(change.old, () => change.new);
  }, body);
}

export async function saveDocument(store: Store, input: Save["documents"][number], author: Author): Promise<number> {
  let id = "id" in input ? input.id : undefined;
  const old = id === undefined ? undefined : await store.document(id);
  const body = "replace" in input && input.replace ? patched(old!, input.replace) : input.body;
  const rewritten = body !== undefined && body !== old?.body;
  if (rewritten && author === "coach" && old?.author === "person" && !("read_version" in input && input.read_version === old.version))
    throw new UserError(
      `The person changed "${old.title}" themselves. Start from their version, then send again with "read_version": ${old.version}. Their version:\n${old.body}`,
      409,
    );
  const doc = {
    kind: input.kind ?? old!.kind,
    title: input.title ?? old!.title,
    body: body ?? old!.body,
  };
  const row: Value[] = [
    doc.kind,
    doc.title,
    input.load ?? old!.load,
    input.active ?? old?.active ?? true,
    input.from === undefined ? (old?.from ?? null) : input.from,
    input.to === undefined ? (old?.to ?? null) : input.to,
    input.review_on === undefined ? (old?.review_on ?? null) : input.review_on,
  ];
  if (id === undefined)
    id = await store.insert(
      "INSERT INTO document (kind, title, load, active, from_day, to_day, review_on, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ...row, store.personId,
    );
  else
    await store.db.all(
      "UPDATE document SET kind = ?, title = ?, load = ?, active = ?, from_day = ?, to_day = ?, review_on = ? WHERE id = ?",
      ...row, id,
    );
  if (rewritten)
    await store.db.all(
      "INSERT INTO document_version (document_id, body, author, at) VALUES (?, ?, ?, ?)", id, doc.body, author, store.now().toISOString(),
    );
  if (("purge_history" in input && input.purge_history) || (rewritten && old?.to_rewrite)) {
    await store.db.all(
      "DELETE FROM document_version WHERE document_id = ? AND id < (SELECT max(id) FROM document_version WHERE document_id = ?)", id, id,
    );
    await store.db.all("UPDATE document SET to_rewrite = false WHERE id = ?", id);
  }
  await store.index("document", id, await store.today(), doc.kind, `${doc.title}\n${doc.body}`);
  return id;
}
