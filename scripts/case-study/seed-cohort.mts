/** Entry point: insert or refresh the synthetic cast. `--remove` deletes it again. */
import { loadEnv } from "./env.mts";
import { CAST, removeCohort, seedCohort } from "./cohort.mts";

const env = loadEnv();
if (process.argv.includes("--remove")) {
  console.log(`removed ${await removeCohort(env)} fixture leads`);
} else {
  const ids = await seedCohort(env);
  console.log(`seeded ${ids.size} fixture leads:`);
  for (const m of CAST) console.log(`  ${m.name.padEnd(18)} ${ids.get(m.email)}`);
}
