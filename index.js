const express = require('express');
const app = express();

app.use(require('./connection').app);

module.exports = app;
