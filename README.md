# 🚀 EchoSyntax | Speak Logic, Get Code 

![EchoSyntax Banner](https://img.shields.io/badge/EchoSyntax-Voice_to_Code-00f2fe?style=for-the-badge&logo=react)
![Built By](https://img.shields.io/badge/Built_By-EchoMind_Duo-d834ff?style=for-the-badge)

**EchoSyntax** is a next-generation Voice-to-Code IDE that bridges the gap between human thought and machine logic. Coding shouldn't be limited by how fast your fingers can type. Just speak your algorithm in natural language, and watch our AI translate, explain, and execute it in real-time.

Built with passion for the Hackathon by **EchoMind Duo**.

---

## ✨ Key Features

* 🎙️ **Voice-to-Code Generation:** Speak your logic, and let AI generate the exact working code.
* 💻 **Dual-Mode IDE:** Features a built-in terminal for backend languages (Python, C++, Java, C) and a live Web Preview for HTML.
* ⚡ **Instant Execution:** Run your generated code instantly via the integrated public compiler.
* 📱 **Fully Responsive:** Beautiful glassmorphism UI that works flawlessly on desktop and mobile.
* 🌍 **Global Standard:** Powered by GPT-OSS, trained to understand pure English prompts and deliver highly accurate algorithms.

---

## 🛠️ The Tech Stack

**Frontend:**
* React.js (Vite)
* Web Speech API (Native browser voice recognition)
* Custom CSS (Glassmorphism & Cyberpunk UI)

**Backend & APIs:**
* Node.js & Express.js
* Groq Cloud API (GPT-OSS for AI logic generation)
* Wandbox / optional Judge0 CE (For cloud code compilation and execution)

---

## 🚀 How to Run Locally

### 1. Clone the Repository
```bash
git clone https://github.com/NiranjanKumar-J/EchoSyntax.git
cd EchoSyntax
```

### 2. Setup the Backend
```bash
cd backend
npm install
```
*Create a `.env` file in the backend folder and add your Groq API Key:*
```env
GROQ_API_KEY=your_api_key_here
```
*Start the backend server:*
```bash
node server.js
```

### 3. Setup the Frontend
Open a new terminal window:
```bash
cd frontend
npm install
npm run dev
```

---

## 👥 The Creators (EchoMind Duo)
* 👑 **Niranjan Kumar J** - Visionary & Developer
* 💡 **Pradeepa K R** - Co-creator & Developer

## Deployment and configuration

- Deploy the backend separately, with its root set to `backend`. Configure `GROQ_API_KEY` and `FRONTEND_ORIGINS` (the exact frontend origin, without a trailing slash). Never commit a real key.
- Deploy the frontend as Vite, with its root set to `frontend`. Set `VITE_API_BASE_URL` to the backend HTTPS URL and rebuild.
- For local development, copy each provided `.env.example` to `.env`, set the server key, run `npm ci` in both folders, then `npm start` in backend and `npm run dev` in frontend.
- Verify `GET /health`, a voice prompt, and a small compiler request. Generation requires a valid Groq key and supported GPT-OSS models; cloud execution defaults to the public Wandbox API, with a shared daily quota and no saved snippets. Set JUDGE0_API_URL and JUDGE0_AUTH_TOKEN to use a compatible Judge0 instance instead.
- Public demo usage is shared across visitors: 4 AI requests/minute and 30/day; 8 compiler requests/minute and 50/day (UTC). The backend uses a dedicated MongoDB database and atomic counters with automatic expiration; set ECHO_QUOTA_MONGODB_URI in Vercel. The server fails closed if quota storage is unavailable. Local development without MongoDB uses in-memory quotas. Keep provider-side spending limits in place; CORS alone is not authentication. The HTML preview runs in a sandboxed iframe.

Python also runs in an isolated browser WebAssembly worker (Pyodide), without using the cloud compiler or its quota. The runtime is loaded from a pinned CDN version; first use may take a moment. Python execution is limited to five seconds after runtime initialization; interactive stdin is not supported in browser mode. C and C++ use Wandbox; Java on Vercel uses a dedicated short-lived Java 17 VM with egress denied and no project secrets. A trusted one-time JDK snapshot is prepared automatically (first use takes longer); it expires after 30 days. Java has a separate shared limit of 2 runs/minute and 10/day, plus the global compiler quota. Vercel Hobby Sandbox usage stops at its free quota; no plan upgrade is needed. A configured Judge0 instance overrides cloud compilation. Do not submit secrets or sensitive source code to public compiler services.

Voice recognition uses your browser microphone only after you click the mic; on supported browsers allow microphone permission and speak, otherwise type your prompt.

Live demo: https://echo-syntax-wb28.vercel.app/
