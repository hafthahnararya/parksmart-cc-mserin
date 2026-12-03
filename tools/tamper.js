// Demo: edit one saved record (flip its status), then run `npm run verify` to see the alert.
const store = require("../src/store");

const rows = store.load();
if (!rows.length) { console.log("No records yet. Run the processor and simulator first."); process.exit(0); }
const i = process.argv[2] !== undefined ? Number(process.argv[2]) : rows.length - 1;
const row = rows[i];
if (!row) { console.log("No record at position", i); process.exit(1); }
row.record.status = row.record.status === "free" ? "taken" : "free";
store.save(rows);
console.log(`Edited record #${row.index} (${row.record.slotId}) to "${row.record.status}". Now run: npm run verify`);
