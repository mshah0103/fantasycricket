import { join, resolve } from 'node:path';
import { createFileArchive } from '../archive.js';
import { findRepoRoot } from '../config.js';
import { buildDirectory } from '../players.js';

// Usage: sm:build-players   (local files only; writes data/history/players.json and teams.json)
const dataDir = resolve(findRepoRoot(), process.env.FC_DATA_DIR || 'data');
const result = await buildDirectory(createFileArchive(dataDir), join(dataDir, 'history'));
console.log(`wrote ${result.players} players and ${result.teams} teams to ${join(dataDir, 'history')}`);
