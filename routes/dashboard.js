const express = require("express");
const router = express.Router();

const { getDashboardData } = require("../controllers/dashboardController");
const { verifyAdmin } = require("../middleware/verifyUser");

// GET /api/dashboard
router.get("/", verifyAdmin, getDashboardData);

module.exports = router;
