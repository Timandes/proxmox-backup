import { readFileSync, writeSync } from "node:fs";
import { readCliVersion, startBudgetTimer } from "./proxmox-backup-cli.mjs";
import { parseConnection, testConnection } from "./proxmox-backup-connection.mjs";
import {readSnapshots,forgetSnapshot} from './proxmox-backup-snapshots.mjs';
import {previewRetention} from './proxmox-backup-prune.mjs';
import {safeDetail} from './proxmox-backup-errors.mjs';
const send = (outcome) => writeSync(4, JSON.stringify(outcome) + "\n");
try {
  const plan = JSON.parse(readFileSync(3, "utf8")), start = performance.now(), remainingMs = () => plan.remainingMs - (performance.now() - start), controller = new AbortController();
  send({ type: "ready" });
  const cancel = startBudgetTimer(remainingMs, () => controller.abort());
  try {
    const { workRoot } = plan.runtime;
    const cliPath = plan.runtime.cliPath;
    let result;
    if (plan.query === "version") result = await readCliVersion(cliPath,{
      signal:controller.signal,remainingMs,
    });
    else {
      const c = parseConnection({ ...plan.connection, secret: plan.credential });
      if (!c) throw Error();
      if (plan.query === "test") result = await testConnection(cliPath, c, controller.signal, remainingMs(), workRoot);
      else if(plan.query === "retentionPreview") result=await previewRetention(plan,{signal:controller.signal,remainingMs});
      else if (plan.query === "snapshots") result=await readSnapshots(plan,{signal:controller.signal,remainingMs});
      else if (plan.query === "deleteSnapshot") result=await forgetSnapshot(plan,{signal:controller.signal,remainingMs});
      else throw Error();
    }
    send({ type: "result", outcome: { state: "succeeded", result } });
  } finally {
    cancel();
  }
} catch (error) {
  try {
    send({ type: "result", outcome: { state: "failed", detail: safeDetail(error.code) } });
  } catch {
  }
}
