  // routes/interview.js
  const express = require("express");
  const router = express.Router();
  const fs = require("fs");
  const { MongoClient, ObjectId } = require("mongodb");
  const PdfParser = require("pdf2json");
  const { createEmbeddings } = require("./embedding");
  const { GoogleGenerativeAI } = require("@google/generative-ai");
  const multer = require("multer");
  const path = require("path");

  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  //const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash-exp" });
  //const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
  const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

  // Configure multer for file upload
  const storage = multer.diskStorage({
    destination: function (req, file, cb) {
      const uploadDir = "./uploads";
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
      const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
      cb(null, "resume-" + uniqueSuffix + path.extname(file.originalname));
    },
  });

  const upload = multer({
    storage: storage,
    fileFilter: function (req, file, cb) {
      if (path.extname(file.originalname).toLowerCase() !== ".pdf") {
        return cb(new Error("Only PDF files are allowed"));
      }
      cb(null, true);
    },
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  // --- load-document and analyze-ats routes unchanged (copied from your original) ---

  // Load PDF and create session
  router.post("/load-document", upload.single("resume"), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No PDF file uploaded" });
      }

      const userId = "user_" + Date.now(); // Simple user ID
      const pdfPath = req.file.path;
      const parser = new PdfParser(this, 1);
      
      parser.loadPDF(pdfPath);

      parser.on("pdfParser_dataReady", async (data) => {
        try {
          const contextPath = `./context-${Date.now()}.txt`;
          await fs.writeFileSync(contextPath, parser.getRawTextContent());
          const content = await fs.readFileSync(contextPath, "utf-8");
          
          const connection = await MongoClient.connect(process.env.DB);
          const db = connection.db("HireVision");
          const collection = db.collection("docs");
          
          const sessionCollection = db.collection("sessions");
          const session = await sessionCollection.insertOne({
            userId: userId,
            createdAt: new Date(),
            pdfPath: pdfPath,
            fileName: req.file.originalname,
          });
          
          const sessionId = session.insertedId.toString();
          
          const splitContent = content.split("\n").filter((l) => l.trim() !== "");

          for (const line of splitContent) {
            try {
              const embeddings = await createEmbeddings(line);
              await collection.insertOne({
                text: line,
                embedding: embeddings,
                sessionId: sessionId,
                userId: userId,
              });
            } catch (err) {
              console.error("Insert error for line:", line, err.message);
            }
          }

          await connection.close();
          fs.unlinkSync(contextPath);
          
          res.json({ 
            message: "Document processed successfully", 
            totalLines: splitContent.length,
            sessionId: sessionId,
            fileName: req.file.originalname
          });
        } catch (err) {
          console.error("Processing error:", err);
          res.status(500).json({ error: "Error processing PDF content" });
        }
      });

      parser.on("pdfParser_dataError", (err) => {
        console.error("PDF parsing error:", err);
        res.status(500).json({ error: "Error parsing PDF file" });
      });

    } catch (error) {
      console.log(error);
      res.status(500).json({ error: "Error processing document" });
    }
  });

  // ATS Analysis
  router.post("/analyze-ats", upload.single("resume"), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No PDF file uploaded" });
      }

      const userId = "user_" + Date.now();
      const jobDescription = req.body.jobDescription || "";
      const pdfPath = req.file.path;
      const parser = new PdfParser(this, 1);
      
      parser.loadPDF(pdfPath);

      parser.on("pdfParser_dataReady", async (data) => {
        try {
          const resumeText = parser.getRawTextContent();
          
          const connection = await MongoClient.connect(process.env.DB);
          const db = connection.db("HireVision");
          
          const sessionCollection = db.collection("sessions");
          const session = await sessionCollection.insertOne({
            userId: userId,
            createdAt: new Date(),
            pdfPath: pdfPath,
            fileName: req.file.originalname,
            jobDescription: jobDescription,
          });
          
          const sessionId = session.insertedId.toString();
          
          const docsCollection = db.collection("docs");
          const splitContent = resumeText.split("\n").filter((l) => l.trim() !== "");

          for (const line of splitContent) {
            try {
              const embeddings = await createEmbeddings(line);
              await docsCollection.insertOne({
                text: line,
                embedding: embeddings,
                sessionId: sessionId,
                userId: userId,
              });
            } catch (err) {
              console.error("Insert error for line:", line, err.message);
            }
          }
          
          const prompt = `You are an ATS (Applicant Tracking System) analyzer. Analyze this resume against the job description and provide a detailed ATS compatibility score.

  RESUME:
  ${resumeText}

  JOB DESCRIPTION:
  ${jobDescription || "General software engineering position"}

  Provide your analysis in this EXACT JSON format (no markdown, just raw JSON):
  {
    "overallScore": 78,
    "matchingKeywords": ["JavaScript", "React", "Node.js", "MongoDB", "AWS"],
    "missingKeywords": ["Docker", "Kubernetes", "GraphQL", "Redis"],
    "recommendations": [
      {
        "category": "Skills",
        "suggestion": "Add Docker and Kubernetes to your technical skills section",
        "impact": "High"
      }
    ]
  }

  IMPORTANT: Return ONLY the JSON object, no additional text or formatting.`;

          const result = await model.generateContent(prompt);
          let analysisText = result.response.text();
          
          analysisText = analysisText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
          const analysis = JSON.parse(analysisText);
          
          await sessionCollection.updateOne(
            { _id: session.insertedId },
            { 
              $set: { 
                atsScore: analysis.overallScore,
                analysis: analysis 
              } 
            }
          );
          
          await connection.close();
          
          res.json({
            success: true,
            sessionId: sessionId,
            totalLines: splitContent.length,
            ...analysis
          });
          
        } catch (err) {
          console.error("Analysis error:", err);
          res.status(500).json({ error: "Error analyzing resume: " + err.message });
        }
      });

      parser.on("pdfParser_dataError", (err) => {
        console.error("PDF parsing error:", err);
        res.status(500).json({ error: "Error parsing PDF file" });
      });

    } catch (error) {
      console.log(error);
      res.status(500).json({ error: "Error processing document" });
    }
  });

  // --- Conversation endpoint (UPDATED) ---
  // router.post("/conversation", async (req, res) => {
  //   let connection;
  //   try {
  //     let sessionId = req.body.sessionId;
      
  //     connection = await MongoClient.connect(process.env.DB);
  //     const db = connection.db("HireVision");
      
  //     if (!sessionId) {
  //       await connection.close();
  //       return res.status(400).json({ error: "Session ID is required" });
  //     }

  //     const sessionCollection = db.collection("sessions");
  //     const session = await sessionCollection.findOne({
  //       _id: new ObjectId(sessionId)
  //     });

  //     if (!session) {
  //       await connection.close();
  //       return res.status(404).json({ error: "Session not found" });
  //     }

  //     const msg = req.body.message;
  //     const action = req.body.action || 'chat';

  //     const concollection = db.collection("conversations");
  //     await concollection.insertOne({
  //       sessionId: sessionId,
  //       message: msg,
  //       role: "USER",
  //       action: action,
  //       createdAt: new Date(),
  //     });

  //     const messageVector = await createEmbeddings(msg);
  //     const docsCollection = db.collection("docs");

  //     const vectorCursor = docsCollection.aggregate([
  //       {
  //         $vectorSearch: {
  //           index: "vector",
  //           path: "embedding",
  //           queryVector: messageVector,
  //           numCandidates: 200,
  //           limit: 50,
  //         },
  //       },
  //       {
  //         $match: {
  //           sessionId: sessionId,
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

  //     const vectorSearchResults = [];
  //     for await (const doc of vectorCursor) {
  //       vectorSearchResults.push(doc);
  //     }

  //     const context = vectorSearchResults.map(doc => doc.text).join("\n");
  //     let prompt = '';
  //     let responseKey = 'answer';

  //     const conversationHistory = await concollection.find({
  //       sessionId: sessionId
  //     }).sort({ createdAt: 1 }).limit(20).toArray();
      
  //     const chatHistory = conversationHistory.map(c => 
  //       `${c.role}: ${c.message}`
  //     ).join("\n");

  //     // --- CHAT MODE: improved instruction to avoid long multi-turn questioning ---
  //     if (action === 'chat' || !action) {
  //       prompt = `You are an AI interview assistant. You have access to the candidate's resume and can have a natural conversation about their experience, skills, and background.

  // RESUME CONTENT:
  // ${context}

  // CONVERSATION HISTORY:
  // ${chatHistory}

  // USER MESSAGE: ${msg}

  // INSTRUCTIONS:
  // 1. Answer based on the resume content when relevant.
  // 2. Keep responses conversational and concise (preferably one short paragraph).
  // 3. Do NOT start a long chain of follow-up questions. You may ask at most ONE clarifying question if strictly necessary.
  // 4. Provide constructive feedback when appropriate and keep responses helpful.

  // YOUR RESPONSE:`;
  //       responseKey = 'answer';
  //     }
  //     // --- ASK QUESTION MODE: server-side hard guard + very strict prompt + normalized JSON output ---
  //     else if (action === 'ask_question') {
  //       const difficulty = (req.body.difficulty || 'medium').toLowerCase();
  //       const questionNumber = Number(req.body.questionNumber || 1);

  //       // Server-side count - ensure we don't exceed 5 asked questions per session
  //       const assistantQuestionsCount = await concollection.countDocuments({
  //         sessionId: sessionId,
  //         role: "ASSISTANT",
  //         action: "ask_question"
  //       });

  //       if (assistantQuestionsCount >= 5) {
  //         // Save a record and return final flag
  //         await concollection.insertOne({
  //           sessionId,
  //           message: `Max questions reached (${assistantQuestionsCount})`,
  //           role: "ASSISTANT",
  //           action: "ask_question",
  //           createdAt: new Date(),
  //         });

  //         await connection.close();
  //         return res.json({
  //           question: "Max questions reached",
  //           isFinal: true,
  //           sessionId
  //         });
  //       }

  //       const previousQuestions = await concollection.find({
  //         sessionId: sessionId,
  //         role: "ASSISTANT",
  //         action: "ask_question"
  //       }).sort({ createdAt: 1 }).toArray();

  //       const askedQuestionsText = previousQuestions.map(q => q.message).join("\n") || "None";

  //       // Very strict prompt to return only one concise question (plain text)
  //       const askPrompt = `You are an expert technical interviewer. Using only the candidate's resume content, ask ONE concise interview question for practice.

  // CONSTRAINTS (must follow exactly):
  // 1) Return EXACTLY one single-line question as plain text, nothing else.
  // 2) Keep it concise (one sentence, under 200 characters).
  // 3) Do NOT include numbering, headings, bullets, meta commentary, or follow-up instructions.
  // 4) Do NOT repeat questions in ${askedQuestionsText === 'None' ? 'this session' : 'the previously asked list'}.
  // 5) Make the question relevant to the candidate's resume content and adjust complexity for ${difficulty.toUpperCase()} level.
  // 6) If this is the 5th question (questionNumber === 5), still return exactly one question — the backend will mark it as final.

  // RESUME CONTEXT:
  // ${context}

  // PREVIOUS QUESTIONS:
  // ${askedQuestionsText}

  // TASK:
  // Ask question ${questionNumber} of 5.

  // YOUR OUTPUT:
  // Only the single question text (no JSON, no markdown).`;

  //       const result = await model.generateContent(askPrompt);
  //       let rawText = result.response.text();

  //       // Normalize: strip fencing and extra wrappers
  //       rawText = rawText.replace(/```(?:\w+)?\n?/g, '').replace(/```\n?/g, '').trim();

  //       // Take first non-empty line as the question
  //       let questionText = rawText.split(/\r?\n/).map(s => s.trim()).find(Boolean) || rawText;
  //       if (questionText.length > 280) questionText = questionText.slice(0, 277) + '...';

  //       // Save assistant question
  //       await concollection.insertOne({
  //         sessionId,
  //         message: questionText,
  //         role: "ASSISTANT",
  //         action: "ask_question",
  //         createdAt: new Date(),
  //       });

  //       // Determine finality
  //       const isFinal = (assistantQuestionsCount + 1) >= 5 || questionNumber >= 5;

  //       await connection.close();

  //       return res.json({
  //         question: questionText,
  //         isFinal: !!isFinal,
  //         sessionId
  //       });
  //     } 
  //     // --- EVALUATE MODE (unchanged) ---
  //     else if (action === 'evaluate') {
  //       const answers = req.body.answers;
  //       const difficulty = req.body.difficulty || 'medium';
        
  //       const questionDocs = await concollection.find({
  //         sessionId: sessionId,
  //         role: "ASSISTANT",
  //         action: "ask_question"
  //       }).sort({ createdAt: 1 }).toArray();
        
  //       const questionsWithAnswers = questionDocs.map((q, idx) => {
  //         const answer = answers.find(a => a.question === idx + 1);
  //         return {
  //           question: q.message.replace(/Question \d+\/5:\n\n/, ''),
  //           userAnswer: answer?.answer || "No answer provided"
  //         };
  //       });
        
  //       prompt = `You are an expert interview evaluator. Evaluate these responses.

  // RESUME CONTENT:
  // ${context}

  // INTERVIEW DIFFICULTY: ${difficulty.toUpperCase()}

  // QUESTIONS AND ANSWERS:
  // ${questionsWithAnswers.map((qa, idx) => `
  // Question ${idx + 1}: ${qa.question}
  // Answer: ${qa.userAnswer}
  // `).join('\n')}

  // Provide evaluation in this EXACT JSON format (no markdown):
  // {
  //   "overallScore": 45,
  //   "answers": [
  //     {
  //       "question": "question text",
  //       "userAnswer": "answer text",
  //       "feedback": "detailed feedback",
  //       "score": "3/10"
  //     }
  //   ],
  //   "strengths": ["strength 1", "strength 2"],
  //   "areasForImprovement": ["area 1", "area 2"],
  //   "recommendation": "overall recommendation"
  // }

  // Return ONLY the JSON object.`;

  //       const result = await model.generateContent(prompt);
  //       let evaluationText = result.response.text();
        
  //       evaluationText = evaluationText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        
  //       try {
  //         const evaluation = JSON.parse(evaluationText);
          
  //         await concollection.insertOne({
  //           sessionId: sessionId,
  //           message: JSON.stringify(evaluation),
  //           role: "ASSISTANT",
  //           action: "evaluate",
  //           createdAt: new Date(),
  //         });
          
  //         await connection.close();
          
  //         return res.json({
  //           success: true,
  //           evaluation: evaluation
  //         });
  //       } catch (parseError) {
  //         console.error("JSON Parse Error:", parseError);
  //         await connection.close();
          
  //         return res.status(500).json({ 
  //           error: "Failed to parse evaluation response"
  //         });
  //       }
  //     }

  //     // Default branch: generate chat/answer content (already handled above for 'chat' action)
  //     const result = await model.generateContent(prompt);
  //     const answer = result.response.text();

  //     await concollection.insertOne({
  //       sessionId: sessionId,
  //       message: answer,
  //       role: "ASSISTANT",
  //       action: action,
  //       createdAt: new Date(),
  //     });

  //     await connection.close();

  //     res.json({ 
  //       [responseKey]: answer,
  //       sessionId: sessionId 
  //     });

  //   } catch (e) {
  //     console.error("Conversation error:", e);
  //     if (connection) await connection.close();
  //     res.status(500).json({ error: e.message });
  //   }
  // });




  // Conversation endpoint (updated to support chat-mode finish -> evaluation)
  router.post("/conversation", async (req, res) => {
    let connection;
    try {
      let sessionId = req.body.sessionId;
      connection = await MongoClient.connect(process.env.DB);
      const db = connection.db("HireVision");

      if (!sessionId) {
        await connection.close();
        return res.status(400).json({ error: "Session ID is required" });
      }

      const sessionCollection = db.collection("sessions");
      const session = await sessionCollection.findOne({
        _id: new ObjectId(sessionId)
      });

      if (!session) {
        await connection.close();
        return res.status(404).json({ error: "Session not found" });
      }

      // Read incoming fields
      let msg = (req.body.message || "").toString();
      let action = (req.body.action || 'chat').toString();

      const concollection = db.collection("conversations");

      // Insert the user's message into conversations (common)
      await concollection.insertOne({
        sessionId: sessionId,
        message: msg,
        role: "USER",
        action: action,
        createdAt: new Date(),
      });

      // If action is chat, detect finish/evaluate trigger phrases in the message
      if (action === 'chat') {
        const finishRegex = /\b(finish the interview|finish interview|finish|show my result|show my results|show result|evaluate|end interview)\b/i;
        if (finishRegex.test(msg)) {
          // Switch to evaluate flow
          action = 'evaluate';
        }
      }

      // Create embeddings for user message to do vector search (used by normal flows)
      const messageVector = await createEmbeddings(msg).catch(err => {
        // If embeddings fail, log and continue (we can still evaluate)
        console.error("Embedding error:", err);
        return null;
      });

      const docsCollection = db.collection("docs");
      let context = '';

      if (messageVector) {
        // Do vector search only if embeddings created successfully
        const vectorCursor = docsCollection.aggregate([
          {
            $vectorSearch: {
              index: "vector",
              path: "embedding",
              queryVector: messageVector,
              numCandidates: 200,
              limit: 50,
            },
          },
          {
            $match: {
              sessionId: sessionId,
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

        context = vectorSearchResults.map(doc => doc.text).join("\n");
      } else {
        // fallback: pull some resume lines from docs if embedding fails
        const sampleDocs = await docsCollection.find({ sessionId }).limit(30).toArray();
        context = sampleDocs.map(d => d.text).join("\n");
      }

      // Build conversation history for context (limit recent 20)
      const conversationHistory = await concollection.find({
        sessionId: sessionId
      }).sort({ createdAt: 1 }).limit(200).toArray();

      const chatHistory = conversationHistory.map(c => `${c.role}: ${c.message}`).join("\n");

      // CHAT MODE: default response prompt (keeps replies concise; don't chain follow-ups)
      if (action === 'chat') {
        const prompt = `You are an AI interview assistant. You have access to the candidate's resume and can have a natural conversation about their experience, skills, and background.

  RESUME CONTENT:
  ${context}

  CONVERSATION HISTORY:
  ${chatHistory}

  USER MESSAGE: ${msg}

  INSTRUCTIONS:
  1. Answer based on the resume content when relevant.
  2. Keep responses conversational and concise (preferably one short paragraph).
  3. Do NOT start a long chain of follow-up questions. You may ask at most ONE clarifying question if strictly necessary.
  4. If the user explicitly asks to finish the interview or asks to show results, do NOT evaluate here — the backend will run the evaluation flow.
  5. Provide constructive feedback when appropriate and keep responses helpful.

  YOUR RESPONSE:`;

        const result = await model.generateContent(prompt);
        const answer = result.response.text();

        await concollection.insertOne({
          sessionId: sessionId,
          message: answer,
          role: "ASSISTANT",
          action: "chat",
          createdAt: new Date(),
        });

        await connection.close();
        return res.json({ answer, sessionId });
      }

      // ASK QUESTION MODE: strict single short question and server-side 5-question guard
      if (action === 'ask_question') {
        const difficulty = (req.body.difficulty || 'medium').toLowerCase();
        const questionNumber = Number(req.body.questionNumber || 1);

        const assistantQuestionsCount = await concollection.countDocuments({
          sessionId: sessionId,
          role: "ASSISTANT",
          action: "ask_question"
        });

        if (assistantQuestionsCount >= 5) {
          // Save a record and return final flag
          await concollection.insertOne({
            sessionId,
            message: `Max questions reached (${assistantQuestionsCount})`,
            role: "ASSISTANT",
            action: "ask_question",
            createdAt: new Date(),
          });

          await connection.close();
          return res.json({
            question: "Max questions reached",
            isFinal: true,
            sessionId
          });
        }

        const previousQuestions = await concollection.find({
          sessionId: sessionId,
          role: "ASSISTANT",
          action: "ask_question"
        }).sort({ createdAt: 1 }).toArray();

        const askedQuestionsText = previousQuestions.map(q => q.message).join("\n") || "None";

        const askPrompt = `You are an expert technical interviewer. Using only the candidate's resume content, ask ONE concise interview question for practice.

  CONSTRAINTS (must follow exactly):
  1) Return EXACTLY one single-line question as plain text, nothing else.
  2) Keep it concise (one sentence, under 200 characters).
  3) Do NOT include numbering, headings, bullets, meta commentary, or follow-up instructions.
  4) Do NOT repeat questions in ${askedQuestionsText === 'None' ? 'this session' : 'the previously asked list'}.
  5) Make the question relevant to the candidate's resume content and adjust complexity for ${difficulty.toUpperCase()} level.
  6) If this is the 5th question (questionNumber === 5), still return exactly one question — the backend will mark it as final.

  RESUME CONTEXT:
  ${context}

  PREVIOUS QUESTIONS:
  ${askedQuestionsText}

  TASK:
  Ask question ${questionNumber} of 5.

  YOUR OUTPUT:
  Only the single question text (no JSON, no markdown).`;

        const result = await model.generateContent(askPrompt);
        let rawText = result.response.text();

        rawText = rawText.replace(/```(?:\w+)?\n?/g, '').replace(/```\n?/g, '').trim();
        let questionText = rawText.split(/\r?\n/).map(s => s.trim()).find(Boolean) || rawText;
        if (questionText.length > 280) questionText = questionText.slice(0, 277) + '...';

        await concollection.insertOne({
          sessionId,
          message: questionText,
          role: "ASSISTANT",
          action: "ask_question",
          createdAt: new Date(),
        });

        const isFinal = (assistantQuestionsCount + 1) >= 5 || questionNumber >= 5;
        await connection.close();

        return res.json({
          question: questionText,
          isFinal: !!isFinal,
          sessionId
        });
      }

      // EVALUATE MODE:
      if (action === 'evaluate') {
        // If front-end provided answers array, use it. Otherwise, build answers from conversation logs.
        let answers = req.body.answers || null;
        const difficulty = (req.body.difficulty || 'medium').toLowerCase();

        // If no answers provided in request body, reconstruct them:
        if (!answers || !Array.isArray(answers) || answers.length === 0) {
          // Get all assistant ask_question docs and then find the next user reply after each question.
          const questionDocs = await concollection.find({
            sessionId: sessionId,
            role: "ASSISTANT",
            action: "ask_question"
          }).sort({ createdAt: 1 }).toArray();

          const reconstructed = [];

          for (const qdoc of questionDocs) {
            // Find the first USER message created after the question's createdAt
            const userReply = await concollection.findOne({
              sessionId: sessionId,
              role: "USER",
              createdAt: { $gt: qdoc.createdAt }
            }, { sort: { createdAt: 1 } });

            reconstructed.push({
              question: qdoc.message,
              answer: userReply ? userReply.message : "No answer provided"
            });
          }

          answers = reconstructed.map((r, idx) => ({ question: idx + 1, answer: r.answer }));
        }

        // Now fetch assistant questions again to create mapping
        const questionDocs = await concollection.find({
          sessionId: sessionId,
          role: "ASSISTANT",
          action: "ask_question"
        }).sort({ createdAt: 1 }).toArray();

        const questionsWithAnswers = questionDocs.map((q, idx) => {
          // Try to find answer from provided answers payload (matching by question index)
          const ansObj = (answers || []).find(a => a.question === idx + 1) || {};
          return {
            question: q.message,
            userAnswer: ansObj.answer || "No answer provided"
          };
        });

        // Build evaluator prompt (strict JSON output)
  //       const evalPrompt = `You are an expert interview evaluator. Evaluate these responses.

  // RESUME CONTENT:
  // ${context}

  // INTERVIEW DIFFICULTY: ${difficulty.toUpperCase()}

  // QUESTIONS AND ANSWERS:
  // ${questionsWithAnswers.map((qa, idx) => `
  // Question ${idx + 1}: ${qa.question}
  // Answer: ${qa.userAnswer}
  // `).join('\n')}

  // Provide evaluation in this EXACT JSON format (no markdown):
  // {
  //   "overallScore": 45,
  //   "answers": [
  //     {
  //       "question": "question text",
  //       "userAnswer": "answer text",
  //       "feedback": "detailed feedback",
  //       "score": "3/10"
  //     }
  //   ],
  //   "strengths": ["strength 1", "strength 2"],
  //   "areasForImprovement": ["area 1", "area 2"],
  //   "recommendation": "overall recommendation"
  // }

  // Return ONLY the JSON object.`;

        const evalPrompt  = `You are an expert interview evaluator. Evaluate these responses.

  RESUME CONTENT:
  ${context}

  INTERVIEW DIFFICULTY: ${difficulty.toUpperCase()}

  QUESTIONS AND ANSWERS:
  ${questionsWithAnswers.map((qa, idx) => `
  Question ${idx + 1}: ${qa.question}
  Answer: ${qa.userAnswer}
  `).join('\n')}

  Provide your evaluation strictly in the following JSON structure (NO markdown, ONLY pure JSON):

  {
    "overallScore": <number between 0 and 100>,
    "answers": [
      {
        "question": "<original question>",
        "userAnswer": "<candidate answer>",
        "feedback": "<detailed feedback>",
        "score": "<score between 0 and 10>"
      }
    ],
    "strengths": ["<strength 1>", "<strength 2>"],
    "areasForImprovement": ["<area 1>", "<area 2>"],
    "recommendation": "<overall recommendation>"
  }

  Rules:
  1. Do NOT reuse example values.
  2. Generate your own dynamic scores.
  3. Ensure the JSON is valid.
  4. Provide realistic evaluation based on the answers.`;


        const result = await model.generateContent(evalPrompt);
        let evaluationText = result.response.text();

        evaluationText = evaluationText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

        try {
          const evaluation = JSON.parse(evaluationText);

          await concollection.insertOne({
            sessionId: sessionId,
            message: JSON.stringify(evaluation),
            role: "ASSISTANT",
            action: "evaluate",
            createdAt: new Date(),
          });

          await connection.close();

          return res.json({
            success: true,
            evaluation: evaluation
          });
        } catch (parseError) {
          console.error("JSON Parse Error:", parseError, "raw response:", evaluationText);
          await concollection.insertOne({
            sessionId: sessionId,
            message: evaluationText,
            role: "ASSISTANT",
            action: "evaluate",
            createdAt: new Date(),
          });
          await connection.close();
          return res.status(500).json({
            error: "Failed to parse evaluation response",
            raw: evaluationText
          });
        }
      }

      // If no branch matched (shouldn't happen), return 400
      await connection.close();
      return res.status(400).json({ error: "Unknown action" });

    } catch (e) {
      console.error("Conversation error:", e);
      if (connection) await connection.close();
      return res.status(500).json({ error: e.message });
    }
  });


  module.exports = router;
