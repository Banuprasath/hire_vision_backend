const express = require("express");
const router = express.Router();
const fs = require("fs");
const { MongoClient, ObjectId } = require("mongodb");
const PdfParser = require("pdf2json");
const parser = new PdfParser(this, 1);
const { createEmbeddings } = require("./embedding");



// Home page
router.get("/", async (req, res) => {
  try {

     const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    const collection = db.collection("docs");
   // await collection.insertOne({ test: "Banu" });
    await connection.close();

    res.json("Banu")
 //   res.render("index", { title: "Express" });
  } catch (error) {
    console.error("Error rendering home:", error);
    res.status(500).send("Server error");
  }
});

// Generate embeddings from query text
router.get("/embeddings", async (req, res) => {
  const { text = "Hello World" } = req.query;
  if (!text || typeof text !== "string") {
    return res
      .status(400)
      .json({ error: 'Valid "text" query param is required' });
  }

  try {
    const embedding = await createEmbeddings(text);
    const truncatedEmbedding = embedding.slice(0, 10);
    res.json({
      success: true,
      inputText: text,
      embedding: truncatedEmbedding,
      dimensions: embedding.length,
    });
  } catch (error) {
    console.error("Embedding error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Load PDF, generate embeddings, store in MongoDB
router.post("/load-document", async (req, res) => {
  try {
    parser.loadPDF("./uploads/resume.pdf");

    // parser.on("pdfParser_dataReady", async (data) => {
    //   await fs.writeFileSync("./context.txt", parser.getRawTextContent());
    //   var content = await fs.readFileSync("./context.txt", "utf-8");
    //   var splitContent = content.split("\n");

    //   for(line of splitContent){
    //     const embeddings = await createEmbeddings(line);
    //     //console.log(embedding); 

    //     await Doc.create({text : line , embedding : embeddings});

    //      res.json("Done");
    //   }
    // });


    parser.on("pdfParser_dataReady", async (data) => {
  await fs.writeFileSync("./context.txt", parser.getRawTextContent());
  const content = await fs.readFileSync("./context.txt", "utf-8");
   const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    const collection = db.collection("docs");
  const splitContent = content.split("\n").filter(l => l.trim() !== "");

  for (const line of splitContent) {
    try {
      const embeddings = await createEmbeddings(line);
      await collection.insertOne({
        text: line,
        embedding: embeddings, // <-- extract actual array
      });
    } catch (err) {
      console.error("Insert error for line:", line, err.message);
    }
  }

  res.json({ message: "Done", totalLines: splitContent.length });
});
   
  } catch (error) {
    res.json("Dandanaka Done");
    console.log(error);
  }
});

module.exports = router;
