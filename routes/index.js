var express = require("express");
const { MongoClient } = require("mongodb");
var router = express.Router();

/* GET home page. */
router.get("/", async function (req, res, next) {
  let client;
  try {
    
    client = new MongoClient(process.env.DB);
    console.log(process.env.DB);


    await client.connect();
    const db = client.db("HireVision");
    const collection = db.collection("docs");

   
    await collection.insertOne({ test: "Success" });

    res.render("index", { title: "Express" });
  } catch (error) {
    console.error("MongoDB connection error:", error);
    res.status(500).send("Database connection failed");
  } finally {
    if (client) {
      await client.close();
    }
  }
});

module.exports = router;
