const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "data", "records.json");

function load() {
  return fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : [];
}
function save(rows) {
  fs.writeFileSync(FILE, JSON.stringify(rows, null, 2));
}

module.exports = { load, save };
