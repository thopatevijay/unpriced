// Proof that the Vercel Workflow wiring works end to end (M0-07): one run, one step, one row.
// M1-02 builds the scan workflow on the same wiring; this file may be deleted then.

export const HELLO_META_KEY = "hello_workflow_at";

export async function helloWorkflow(): Promise<{ at: string }> {
  "use workflow";
  const at = await writeHelloTimestamp();
  return { at };
}

async function writeHelloTimestamp(): Promise<string> {
  "use step";
  // Imported inside the step: the workflow sandbox bundle must not pull in the database driver.
  const { getDb } = await import("@/db/client");
  const { appMeta } = await import("@/db/schema");
  const at = new Date().toISOString();
  await getDb()
    .insert(appMeta)
    .values({ key: HELLO_META_KEY, value: at })
    .onConflictDoUpdate({ target: appMeta.key, set: { value: at, updatedAt: new Date() } });
  return at;
}
