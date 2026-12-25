// Puts a copy back into an empty database, the one the server would use: npm run restore -- coach.tar.gz
import { readFileSync } from "node:fs";
import { restoreArchive } from "../src/server/archive.ts";
import { openDatabase } from "../src/server/open.ts";

const [file] = process.argv.slice(2);
if (!file) throw new Error("Usage : npm run restore -- coach.tar.gz");
const { database, close } = await openDatabase(process.env);
const { entries, photos } = await restoreArchive(database, readFileSync(file));
console.log(`Restauré : ${entries} entrées, ${photos} photos.`);
await close();
process.exit(0);
