const path = require('path');
const dotenv = require('dotenv');

function loadEnvironment(projectRoot = path.resolve(__dirname, '..')) {
  return dotenv.config({
    path: [
      path.join(projectRoot, '.env.local'),
      path.join(projectRoot, '.env'),
    ],
  });
}

module.exports = loadEnvironment;
