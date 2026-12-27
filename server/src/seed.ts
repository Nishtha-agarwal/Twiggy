import { seedDatabase, closeDb } from './db.js';

const force = process.argv.includes('--force');
const stats = seedDatabase(force);
console.log(
  `Twiggy database seeded: ${stats.restaurantsSeeded} restaurants, ${stats.dishesSeeded} dishes, ${stats.injectionsFlagged} prompt-injections sanitized, ${stats.demoUsersSeeded} new demo users.`
);
closeDb();
