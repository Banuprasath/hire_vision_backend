# HireVision - AI Interview Platform

## Setup Instructions

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Environment Setup**
   - Copy `.env.example` to `.env`
   - Add your API keys:
     - `GEMINI_API_KEY`: Get from Google AI Studio
     - `HUGGINGFACE_API_KEY`: Get from HuggingFace
     - `DB`: MongoDB connection string

3. **MongoDB Setup**
   - Install MongoDB locally or use MongoDB Atlas
   - Create vector search index on `docs` collection:
     ```json
     {
       "fields": [
         {
           "type": "vector",
           "path": "embedding",
           "numDimensions": 384,
           "similarity": "cosine"
         }
       ]
     }
     ```

4. **Start Application**
   ```bash
   npm start
   ```

5. **Access Application**
   - Open browser to `http://localhost:3000`
   - Upload resume and start practicing immediately!

## Features

- **Direct Access**: No authentication required
- **Resume Upload**: PDF parsing and processing
- **ATS Analysis**: Compatibility scoring with job descriptions
- **AI Interview**: Personalized questions based on resume
- **Performance Tracking**: Detailed feedback and scoring

## Usage

1. Open the application in your browser
2. Upload your PDF resume
3. Choose between:
   - **ATS Analysis**: Check resume compatibility
   - **AI Interview**: Practice with AI interviewer
4. Get detailed feedback and improve your skills