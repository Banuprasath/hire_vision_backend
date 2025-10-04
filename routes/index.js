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

// Home page - Render the interview chatbot
router.get("/", async (req, res) => {
  try {
    res.render("index.ejs", { title: "AI Interview Bot" });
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
            embedding: embeddings,
          });
        } catch (err) {
          console.error("Insert error for line:", line, err.message);
        }
      }

      await connection.close();
      res.json({ message: "Done", totalLines: splitContent.length });
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: "Error processing document" });
  }
});

// Interview conversation endpoint
router.post("/conversation", async (req, res) => {
  try {
    let sessionId = req.body.sessionId;
    const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    
    // Create or find session
    if (!sessionId) {
      const collection = db.collection("sessions");
      const sessionData = await collection.insertOne({ 
        createdAt: new Date(),
        difficulty: req.body.difficulty || 'medium'
      });
      sessionId = sessionData.insertedId.toString();
    }

    const msg = req.body.message;
    const action = req.body.action;

    // Save user message
    const concollection = db.collection("conversations");
    await concollection.insertOne({
      sessionId: sessionId,
      message: msg,
      role: "USER",
      action: action,
      createdAt: new Date(),
    });

    // Get resume context from vector search
    const messageVector = await createEmbeddings(msg);
    const docsCollection = db.collection("docs");

    const vectorCursor = docsCollection.aggregate([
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

    const vectorSearchResults = [];
    for await (const doc of vectorCursor) {
      vectorSearchResults.push(doc);
    }

    const context = vectorSearchResults.map(doc => doc.text).join("\n");

    let prompt = '';

    // Different prompts based on action
    if (action === 'ask_question') {
      const difficulty = req.body.difficulty;
      const questionNumber = req.body.questionNumber;
      
      prompt = `You are an interview bot. Based on this resume context:

${context}

Ask question number ${questionNumber} out of 5 at ${difficulty} difficulty level. 
The question should be relevant to the candidate's skills and experience mentioned in the resume.
Ask only ONE clear and specific question. Do not provide any explanation or context, just the question.`;
    } 
    else if (action === 'evaluate') {
      const answers = req.body.answers;
      
      prompt = `You are an interview evaluator. Based on this resume:

${context}

The candidate answered 5 ${req.body.difficulty || 'medium'} difficulty questions:
${JSON.stringify(answers, null, 2)}

Please evaluate their performance and provide:
1. Overall score out of 100
2. Detailed feedback on each answer
3. Strengths and areas for improvement
4. Final recommendation

Format your response clearly with the score at the top.`;
    }

    // Get AI response
    const result = await model.generateContent(prompt);
    const answer = result.response.text();

    // Save bot response
    await concollection.insertOne({
      sessionId: sessionId,
      message: answer,
      role: "ASSISTANT",
      action: action,
      createdAt: new Date(),
    });

    await connection.close();

    // Send response based on action
    if (action === 'ask_question') {
      res.json({ 
        question: answer,
        sessionId: sessionId 
      });
    } else if (action === 'evaluate') {
      res.json({ 
        evaluation: answer,
        sessionId: sessionId 
      });
    } else {
      res.json(answer);
    }

  } catch (e) {
    console.error("Conversation error:", e);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;