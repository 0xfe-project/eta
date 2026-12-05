import process from "node:process";

// Ink's colour library reads FORCE_COLOR once on import.
process.env.FORCE_COLOR = "3";
