const mongoose = require('mongoose');

let connectionPromise;
let indexPromise;

function connectToDatabase() {
  if (mongoose.connection.readyState === 1) {
    return Promise.resolve(mongoose.connection);
  }
  if (connectionPromise) return connectionPromise;

  const databaseUri = process.env.DATABASE_CONNECTION_STRING;
  if (!databaseUri) {
    return Promise.reject(new Error('DATABASE_CONNECTION_STRING is required'));
  }

  const connect = mongoose.connection.readyState === 2
    ? mongoose.connection.asPromise()
    : mongoose.connect(databaseUri, {
      serverSelectionTimeoutMS: 10000,
      autoIndex: false,
    });

  let pendingConnection;
  pendingConnection = Promise.resolve(connect).then(
    (connection) => {
      if (connectionPromise === pendingConnection) connectionPromise = null;
      return connection;
    },
    (error) => {
      if (connectionPromise === pendingConnection) connectionPromise = null;
      throw error;
    }
  );
  connectionPromise = pendingConnection;
  return pendingConnection;
}

function ensureDatabaseIndexes() {
  if (indexPromise) return indexPromise;
  if (mongoose.connection.readyState !== 1) {
    return Promise.reject(new Error('Connect to MongoDB before ensuring database indexes'));
  }

  const Orders = require('../models/Orders');
  const Products = require('../models/Products');
  const Users = require('../models/Users');
  const Contacts = require('../models/Contact');
  const AdminAuditLog = require('../models/AdminAuditLog');
  const PendingImageDeletion = require('../models/PendingImageDeletion');
  const ShippingRates = require('../models/ShippingRates');
  let pendingIndexes;
  pendingIndexes = Promise.all([
    Orders.createIndexes(),
    Products.createIndexes(),
    Users.createIndexes(),
    Contacts.createIndexes(),
    AdminAuditLog.createIndexes(),
    PendingImageDeletion.createIndexes(),
    ShippingRates.createIndexes(),
  ]).then(
    (indexes) => indexes,
    (error) => {
      if (indexPromise === pendingIndexes) indexPromise = null;
      throw error;
    }
  );
  indexPromise = pendingIndexes;
  return pendingIndexes;
}

module.exports = {
  connectToDatabase,
  ensureDatabaseIndexes,
};
