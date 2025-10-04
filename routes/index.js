const express = require("express");
const router = express.Router();
const fs = require("fs");
const { MongoClient, ObjectId } = require("mongodb");
const PdfParser = require("pdf2json");
const parser = new PdfParser(this, 1);
const { createEmbeddings } = require("./embedding");
const { GoogleGenerativeAI } = require("@google/generative-ai");


const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash-exp" });

// Home page
router.get("/", async (req, res) => {
  try {
    const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    const collection = db.collection("docs");
    // await collection.insertOne({ test: "Banu" });
    await connection.close();

    res.json("Banu");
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
      const splitContent = content.split("\n").filter((l) => l.trim() !== "");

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

// router.post("/conversation", async (req, res) => {
//   try {
//     let sessionId = req.body.sessionId;
//     const connection = await MongoClient.connect(process.env.DB);
//     const db = connection.db("HireVision");
//     if (!sessionId) {
//       const collection = db.collection("sessions");
//       const sessionData = collection.insertOne({ createdAt: new Date() });
//       sessionId = sessionData._id;
//     }

//     if (sessionId) {
//       const collection = db.collection("sessions");

//       const sessionData = await collection.findOne({
//         _id: new ObjectId(sessionId),
//       });

//       if (sessionData) {
//         sessionId = sessionData._id;
//         return res.json("Session Found");
//       } else {
//         return res.json("Session Not Found");
//       }
//     }

//     //Let's work on Conversation (RAG)

//     const msg = req.body.message;
//     const concollection = db.collection("conversations");
//     await concollection.insertOne({
//       sessionId: sessionId,
//       message: msg,
//       role: "USER",
//       createdAt: new Date(),
//     });

//     // convert message to vector

//     const messageVector = await createEmbeddings(req.body.message);

//     const docsCollection = db.collection("docs");

//     const vectorCursor = await docsCollection.aggregate([
//       {
//         $vectorSearch: {
//           index: "vector",
//           path: "embedding",
//           queryVector: messageVector,
//           numCandidates: 150,
//           limit: 10,
//         },
//       },
//       {
//         $project: {
//           _id: 0,
//           text: 1,
//           score: { $meta: "vectorSearchScore" },
//         },
//       },
//     ]);

//     // Collect results into an array
//     const vectorSearchResults = [];
//     for await (const doc of vectorCursor) {
//       vectorSearchResults.push(doc);
//     }

//     // Send the array as JSON
//     res.json(vectorSearchResults);
//   } catch (e) {
//     console.log(e);
//   }
// });


router.post("/conversation", async (req, res) => {
  try {
    let sessionId = req.body.sessionId;
    const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    if (!sessionId) {
      const collection = db.collection("sessions");
      const sessionData = collection.insertOne({ createdAt: new Date() });
      sessionId = sessionData._id;
    }

    if (sessionId) {
      const collection = db.collection("sessions");

      const sessionData = await collection.findOne({
        _id: new ObjectId(sessionId),
      });

      if (sessionData) {
        sessionId = sessionData._id;
        return res.json("Session Found");
      } else {
        return res.json("Session Not Found");
      }
    }

    //Let's work on Conversation (RAG)

    const msg = req.body.message;
    const concollection = db.collection("conversations");
    await concollection.insertOne({
      sessionId: sessionId,
      message: msg,
      role: "USER",
      createdAt: new Date(),
    });

    // convert message to vector

    const messageVector = await createEmbeddings(req.body.message);

    const docsCollection = db.collection("docs");

    const vectorCursor = await docsCollection.aggregate([
      {
        $vectorSearch: {
          index: "vector",
          path: "embedding",
          queryVector: messageVector,
          numCandidates: 150,
          limit: 10,
        },
      },
      {
        $project: {
          _id: 0,
          text: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);

    // Collect results into an array
    const vectorSearchResults = [];
    for await (const doc of vectorCursor) {
      vectorSearchResults.push(doc);
    }

    // ✅ GEMINI AI INTEGRATION STARTS HERE
    // const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    // const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash-exp" });

    const context = vectorSearchResults.map(doc => doc.text).join("\n");

    const prompt = `You are a humble helper who can answer questions from the given context.

Context:
${context}

Question: ${msg}

Please provide a helpful answer based only on the context above.`;

    const result = await model.generateContent(prompt);
    const answer = result.response.text();

    //console.log(prompt);

    // Send the array as JSON
    res.json(answer);
  } catch (e) {
    console.log(e);
  }
});

module.exports = router;
