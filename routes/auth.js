const express = require('express');
const router = express.Router();
const { MongoClient } = require('mongodb');

// Simple login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  try {
    const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    const users = db.collection("users");
    
    const user = await users.findOne({ username, password });
    
    if (user) {
      req.session.userId = user._id.toString();
      req.session.username = user.username;
      res.json({ success: true, redirect: '/dashboard' });
    } else {
      res.status(401).json({ error: 'Invalid credentials' });
    }
    
    await connection.close();
  } catch (error) {
    res.status(500).json({ error: 'Login failed' });
  }
});

// Simple register
router.post('/register', async (req, res) => {
  const { username, password, email } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  try {
    const connection = await MongoClient.connect(process.env.DB);
    const db = connection.db("HireVision");
    const users = db.collection("users");
    
    const existing = await users.findOne({ username });
    if (existing) {
      return res.status(400).json({ error: 'Username already exists' });
    }
    
    const result = await users.insertOne({
      username,
      password,
      email: email || '',
      createdAt: new Date()
    });
    
    req.session.userId = result.insertedId.toString();
    req.session.username = username;
    res.json({ success: true, redirect: '/dashboard' });
    
    await connection.close();
  } catch (error) {
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Logout
router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true, redirect: '/' });
});

module.exports = router;