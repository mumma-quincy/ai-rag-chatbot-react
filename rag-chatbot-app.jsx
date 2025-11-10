import React, { useState, useEffect, useRef } from 'react';

// --- API Configuration ---
// NOTE: No API key is needed here; it's handled by the environment.
const API_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent";
const API_KEY = ""; // Leave as empty string

// --- Helper Functions ---

/**
 * A simple text chunking function.
 * Splits text by paragraphs (double newlines) and then by sentences
 * if the paragraph is too long. This simulates document preprocessing.
 * @param {string} text - The input text to chunk.
 * @returns {string[]} An array of text chunks.
 */
const chunkText = (text) => {
  const paragraphs = text.split(/\n\s*\n/).filter(p => p.trim().length > 0);
  const chunks = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length < 500) { // Keep reasonable-length paragraphs
      chunks.push(paragraph);
    } else {
      // If a paragraph is too long, split by sentences.
      const sentences = paragraph.match(/[^.!?]+[.!?]*/g) || [paragraph];
      sentences.forEach(sentence => {
        if (sentence.trim().length > 0) {
          chunks.push(sentence.trim());
        }
      });
    }
  }
  return chunks;
};

/**
 * A simple keyword-based similarity search.
 * This simulates a vector database retrieval step.
 * It finds the chunk with the most overlapping keywords from the query.
 * @param {string} query - The user's question.
 * @param {string[]} chunks - The array of text chunks (knowledge base).
 * @returns {string} The most relevant chunk.
 */
const findMostRelevantChunk = (query, chunks) => {
  const queryWords = new Set(query.toLowerCase().split(/\s+/).filter(w => w.length > 2));
  if (chunks.length === 0) {
    return "";
  }

  let bestChunk = chunks[0];
  let maxScore = 0;

  for (const chunk of chunks) {
    const chunkWords = new Set(chunk.toLowerCase().split(/\s+/));
    let currentScore = 0;
    for (const word of queryWords) {
      if (chunkWords.has(word)) {
        currentScore++;
      }
    }

    if (currentScore > maxScore) {
      maxScore = currentScore;
      bestChunk = chunk;
    }
  }

  // If no good match, just return the first chunk as fallback context
  return maxScore > 0 ? bestChunk : chunks[0] || ""; 
};

/**
 * Calls the Gemini API with the augmented prompt.
 * Implements exponential backoff for retries.
 * @param {string} prompt - The final prompt (system + context + query).
 * @returns {Promise<string>} The API's text response.
 */
const fetchWithExponentialBackoff = async (url, payload, retries = 5, delay = 1000) => {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const result = await response.json();
      const candidate = result.candidates?.[0];
      
      if (candidate && candidate.content?.parts?.[0]?.text) {
        return candidate.content.parts[0].text;
      } else {
        throw new Error("Invalid API response structure.");
      }

    } catch (error) {
      console.warn(`API call attempt ${i + 1} failed. Retrying in ${delay}ms...`, error);
      if (i === retries - 1) {
        throw error; // Throw error on last attempt
      }
      await new Promise(resolve => setTimeout(resolve, delay));
      delay *= 2; // Exponential backoff
    }
  }
  throw new Error("API call failed after all retries.");
};

// --- React Components ---

/**
 * Message Component
 * Renders a single chat message (from user or assistant).
 */
const ChatMessage = ({ message }) => {
  const { sender, text } = message;
  const isUser = sender === 'user';
  
  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} mb-4`}>
      <div 
        className={`max-w-3/4 rounded-2xl px-4 py-3 shadow-md ${
          isUser 
            ? 'bg-blue-600 text-white rounded-br-none' 
            : 'bg-gray-100 text-gray-800 rounded-bl-none'
        }`}
      >
        <p className="whitespace-pre-wrap">{text}</p>
      </div>
    </div>
  );
};

/**
 * Loading Spinner Component
 */
const LoadingSpinner = () => (
  <div className="flex justify-start mb-4">
    <div className="bg-gray-100 text-gray-800 rounded-2xl rounded-bl-none px-4 py-3 shadow-md">
      <div className="flex items-center space-x-2">
        <div className="w-2 h-2 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '0s' }}></div>
        <div className="w-2 h-2 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></div>
        <div className="w-2 h-2 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '0.4s' }}></div>
      </div>
    </div>
  </div>
);

/**
 * Main App Component
 */
export default function App() {
  // --- State ---
  const [knowledgeBase, setKnowledgeBase] = useState('');
  const [knowledgeChunks, setKnowledgeChunks] = useState([]);
  const [isProcessed, setIsProcessed] = useState(false);
  
  const [messages, setMessages] = useState([
    { sender: 'assistant', text: "Hello! Please paste your 'knowledge base' (like your CV or other text) into the box on the left and hit 'Process'. Then, you can ask me questions about it." }
  ]);
  const [userInput, setUserInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  
  const chatEndRef = useRef(null);

  // --- Effects ---
  
  // Auto-scroll to the latest message
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // --- Handlers ---
  
  /**
   * Processes the raw text from the knowledge base into chunks.
   */
  const handleProcessKnowledge = () => {
    if (!knowledgeBase.trim()) {
      setError("Knowledge base cannot be empty.");
      return;
    }
    setError(null);
    const chunks = chunkText(knowledgeBase);
    setKnowledgeChunks(chunks);
    setIsProcessed(true);
    setMessages([
      { sender: 'assistant', text: `Knowledge base processed! I now have ${chunks.length} text chunks. Feel free to ask me any questions about the content.` }
    ]);
  };

  /**
   * Handles sending a new message (from user).
   */
  const handleSendMessage = async (e) => {
    e.preventDefault();
    const query = userInput.trim();
    if (!query || isLoading || !isProcessed) {
      if (!isProcessed) {
        setError("Please process a knowledge base first.");
      }
      return;
    }

    setError(null);
    setIsLoading(true);
    setMessages(prev => [...prev, { sender: 'user', text: query }]);
    setUserInput('');

    try {
      // --- This is the RAG Pipeline ---
      
      // 1. Retrieve: Find the most relevant context
      const relevantContext = findMostRelevantChunk(query, knowledgeChunks);
      
      // 2. Augment: Create the prompt
      const systemPrompt = "You are an expert assistant. You MUST answer the user's question based *only* on the provided context. If the answer is not found in the context, clearly state that you cannot answer based on the given information.";
      const augmentedPrompt = `Context:\n---\n${relevantContext}\n---\n\nQuestion:\n${query}`;

      // 3. Generate: Call the API
      const payload = {
        contents: [{ parts: [{ text: augmentedPrompt }] }],
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
      };

      const apiUrlWithKey = `${API_URL}?key=${API_KEY}`;
      const apiResponse = await fetchWithExponentialBackoff(apiUrlWithKey, payload);

      setMessages(prev => [...prev, { sender: 'assistant', text: apiResponse }]);

    } catch (err) {
      console.error("Error in RAG pipeline:", err);
      const errorText = `Sorry, I encountered an error: ${err.message}. Please try again.`;
      setMessages(prev => [...prev, { sender: 'assistant', text: errorText }]);
    } finally {
      setIsLoading(false);
    }
  };
  
  return (
    <div className="flex h-screen bg-gray-100 font-sans">
      
      {/* Left Panel: Knowledge Base */}
      <div className="w-1/3 h-full flex flex-col bg-white shadow-lg p-6 border-r border-gray-200">
        <h2 className="text-2xl font-bold text-gray-800 mb-4">Knowledge Base</h2>
        <p className="text-sm text-gray-600 mb-4">
          Paste the content you want to chat about (e.g., your CV, technical documentation, articles).
        </p>
        <textarea
          className="flex-grow w-full p-3 border border-gray-300 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="Paste your text here..."
          value={knowledgeBase}
          onChange={(e) => setKnowledgeBase(e.target.value)}
          disabled={isProcessed}
        />
        <button
          className={`w-full mt-4 px-4 py-3 font-semibold text-white rounded-lg shadow-md transition-colors ${
            isProcessed 
              ? 'bg-green-600 hover:bg-green-700' 
              : 'bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-50'
          }`}
          onClick={handleProcessKnowledge}
          disabled={isProcessed}
        >
          {isProcessed ? '✓ Processed' : 'Process Knowledge Base'}
        </button>
        {isProcessed && (
          <button
            className="w-full mt-2 px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200"
            onClick={() => {
              setIsProcessed(false);
              setKnowledgeBase('');
              setKnowledgeChunks([]);
              setMessages([{ sender: 'assistant', text: "Knowledge base cleared. Ready for new content." }]);
            }}
          >
            Reset
          </button>
        )}
      </div>
      
      {/* Right Panel: Chat */}
      <div className="w-2/3 h-full flex flex-col">
        {/* Header */}
        <div className="bg-white shadow-md p-4 border-b border-gray-200">
          <h1 className="text-2xl font-bold text-center text-gray-900">AI RAG Chatbot</h1>
        </div>

        {/* Chat Messages */}
        <div className="flex-grow p-6 overflow-y-auto bg-gray-50">
          {messages.map((msg, index) => (
            <ChatMessage key={index} message={msg} />
          ))}
          {isLoading && <LoadingSpinner />}
          {error && (
            <div className="flex justify-center my-2">
              <span className="px-4 py-2 bg-red-100 text-red-700 rounded-lg shadow-md">{error}</span>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>
        
        {/* Input Form */}
        <div className="bg-white p-6 shadow-inner border-t border-gray-200">
          <form onSubmit={handleSendMessage} className="flex space-x-4">
            <input
              type="text"
              className="flex-grow px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder={isProcessed ? "Ask a question about the knowledge base..." : "Please process a knowledge base first"}
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              disabled={!isProcessed || isLoading}
            />
            <button
              type="submit"
              className="px-6 py-3 font-semibold text-white bg-blue-600 rounded-lg shadow-md hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-50 disabled:opacity-50"
              disabled={!isProcessed || isLoading || !userInput.trim()}
            >
              Send
            </button>
          </form>
        </div>
      </div>
      
    </div>
  );
}