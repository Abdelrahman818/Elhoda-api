require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const { connectToDatabase, ensureDatabaseIndexes } = require('../config/database');

async function main() {
  await connectToDatabase();
  await ensureDatabaseIndexes();
  console.log('Required database indexes are ready.');
}

main()
  .catch((error) => {
    console.error('Database index setup failed', {
      error: error.name || 'Error',
      code: error.code || 'UNKNOWN',
    });
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });
