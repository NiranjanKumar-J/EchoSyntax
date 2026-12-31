import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FaMicrophone, FaCode, FaPlay, FaTimes } from 'react-icons/fa';
import './App.css';
import { runBrowserPython } from './browserPython';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '')).replace(/\/$/, '');
const api = axios.create({ baseURL: API_BASE, timeout: 55000 });

function App() {
  const [isListening, setIsListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const recognitionRef = useRef(null);
  const [transcript, setTranscript] = useState('');
  const [generatedCode, setGeneratedCode] = useState('');
  const [displayedCode, setDisplayedCode] = useState('');
  const [aiLanguage, setAiLanguage] = useState('');
  const [loading, setLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [copied, setCopied] = useState(false);

  const [showEditorWorkspace, setShowEditorWorkspace] = useState(false);
  const [editorCode, setEditorCode] = useState('');
  const [editorLang, setEditorLang] = useState('python');
  const [editorOutput, setEditorOutput] = useState('');
  const [htmlContent, setHtmlContent] = useState(''); 
  const [isExecuting, setIsExecuting] = useState(false);

  useEffect(() => () => {
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch { /* already stopped */ }
      recognitionRef.current = null;
    }
    window.speechSynthesis?.cancel();
  }, []);

  const startListening = () => {
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { recognitionRef.current = null; setIsListening(false); }
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceStatus('Voice recognition is unavailable in this browser. Use Chrome or Edge, or type your prompt.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = false;
    setIsListening(true);
    setVoiceStatus('Listening… speak your coding logic.');
    recognition.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript;
      if (text) {
        setTranscript(text.slice(0, 8000));
        setVoiceStatus('Speech captured. Edit the prompt or select Get Code.');
      }
    };
    recognition.onerror = (event) => {
      const messages = {
        'not-allowed': 'Microphone permission denied. Allow it in browser settings, or type your prompt.',
        'audio-capture': 'No microphone was detected. Connect a microphone or type your prompt.',
        'no-speech': 'No speech detected. Try again or type your prompt.',
        'network': 'Speech recognition needs a working network connection. You can still type.'
      };
      setVoiceStatus(messages[event.error] || 'Voice recognition stopped. Try again or type your prompt.');
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      setIsListening(false);
      setVoiceStatus(previous => previous.startsWith('Listening') ? 'Listening stopped. Try again or type your prompt.' : previous);
    };
    try { recognition.start(); }
    catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceStatus('Could not start the microphone. Check browser permissions or type your prompt.');
    }
  };

  const typeText = async (fullText) => {
    setIsTyping(true);
    setDisplayedCode('');
    for (let i = 0; i <= fullText.length; i++) {
      setDisplayedCode(fullText.slice(0, i));
      await new Promise(r => setTimeout(r, 15));
    }
    setIsTyping(false);
  };

  const fetchCodeFromAI = async () => {
    if (!transcript.trim()) return;
    setLoading(true);
    setGeneratedCode('');
    setDisplayedCode('');
    
    try {
      const response = await api.post('/generate-code', {
        userPrompt: transcript.trim()
      });
      
      const codeRes = response.data.code;
      setGeneratedCode(codeRes);
      setAiLanguage(response.data.language || 'Code');
      setLoading(false);
      
      speakExplanation(response.data.explanation);
      typeText(codeRes);
    } catch (error) {
      console.error(error);
      alert(error.response?.data?.error || 'Cannot reach the backend. Check the API URL and server.');
      setLoading(false);
    }
  };

  
  const speakExplanation = (text) => {
    if (!text || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US'; 
    window.speechSynthesis.speak(utterance);
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const executeCodeInEditor = async () => {
    if (!editorCode) return;
    setIsExecuting(true);

    if (editorLang === 'html') {
      setEditorOutput(''); 
      setHtmlContent(editorCode); 
      setIsExecuting(false);
      return;
    }

    setHtmlContent('');
    if (editorLang === 'python') {
      setEditorOutput('Starting isolated browser Python runtime...');
      try {
        const result = await runBrowserPython(editorCode);
        const output = [result.output, result.errors].filter(Boolean).join('\n');
        setEditorOutput(output || 'Program executed successfully (No output)');
        setIsExecuting(false);
        return;
      } catch {
        setEditorOutput('Browser runtime unavailable. Trying the cloud compiler...');
      }
    }
    setEditorOutput(editorLang === 'java' ? 'Starting isolated Java runner… first use may take a few minutes.' : 'Compiling and Running... ⏳\nConnecting to Server...');

    const languageMap = {
      'python': 'cpython-3.10.6',
      'java': 'openjdk-jdk-17.0.3+7',
      'cpp': 'gcc-12.1.0',
      'c': 'gcc-12.1.0-c'
    };

    const compilerName = languageMap[editorLang];

    try {
      const response = await api.post('/execute-code', {
        compiler: compilerName,
        code: editorCode,
        save: false
      }, { timeout: editorLang === 'java' ? 225000 : 55000 });
      
      if (response.data.status === '0') {
        setEditorOutput(response.data.program_message || 'Program executed successfully (No output)');
      } else {
        const errorMsg = response.data.compiler_error || response.data.program_error || response.data.program_message || 'Unknown Error';
        setEditorOutput(`Error:\n${errorMsg}`);
      }
    } catch (error) {
      console.error("Execution error:", error);
      setEditorOutput(error.response?.data?.error || 'Failed to run code. Check the API URL and backend.');
    }
    setIsExecuting(false);
  };

  const resetAll = () => {
    setTranscript('');
    setGeneratedCode('');
    setDisplayedCode('');
    setAiLanguage('');
  };

  return (
    <div className="app-container">
      <nav className="navbar">
        <div className="logo-container">
          <img src="/logo.png" alt="EchoSyntax Logo" className="custom-logo" />
          <div className="logo-text">
            <span className="title">EchoSyntax</span>
            <span className="subtitle">Speak Logic, Get Code</span>
          </div>
        </div>
        <div className="nav-links">
          <button className="nav-editor-btn" onClick={() => setShowEditorWorkspace(true)}>
            💻 Editor
          </button>
          <a href="#about">About</a>
          <button className="try-again-btn" onClick={resetAll}>
            <span className="icon">⛶</span> Clear
          </button>
        </div>
      </nav>

      {!showEditorWorkspace ? (
        <main className="main-content">
          <header className="hero">
            <h1>Speak Logic, Get Code</h1>
            <p>Tell the logic, we'll generate the code</p>
          </header>

          <div className="transcript-wrapper">
              <textarea
                className={`transcript-box ${transcript ? 'active' : ''}`}
                aria-label="Type or dictate your coding prompt"
                placeholder="Type or speak: Write a program to print numbers from 1 to 5"
                value={transcript}
                onChange={(event) => setTranscript(event.target.value)}
                maxLength={8000}
                rows={3}
                style={{ width: "min(90%, 700px)", resize: "vertical", fontFamily: "inherit" }}
              />
          </div>

          <div className="interaction-area">
            <div className="mic-section">
              <div className={`mic-glow-wrapper ${isListening ? 'listening' : ''}`}>
                <button className="mic-button" onClick={startListening} aria-label={isListening ? "Stop listening" : "Start voice recognition"} aria-pressed={isListening}>
                  <FaMicrophone className="mic-icon" />
                </button>
              </div>
              <h3 className="mic-title">{isListening ? "Click to Stop" : "Click & Speak"}</h3>
              {voiceStatus && <p role="status" style={{maxWidth: "260px", textAlign: "center", marginTop: "8px", fontSize: "0.85rem"}}>{voiceStatus}</p>}
            </div>

            <div className="code-section-wrapper">
              <div className="code-section">
                <div className="window-header">
                  <div className="dots">
                    <span className="dot red"></span>
                    <span className="dot yellow"></span>
                    <span className="dot green"></span>
                  </div>
                  <div className="header-center">
                    <span className="title">Generated Code</span>
                    {aiLanguage && <span className="lang-badge">⚡ {aiLanguage}</span>}
                  </div>
                  <div className="header-actions">
                    {generatedCode && (
                      <button className="copy-btn" onClick={copyToClipboard} disabled={isTyping}>
                        {copied ? "✅ Copied" : "📋 Copy"}
                      </button>
                    )}
                  </div>
                </div>

                <div className="code-content">
                  {loading ? (
                    <p className="loading-text">Generating Magic... ⏳</p>
                  ) : (
                    <pre>
                      <code>{displayedCode || '// Your generated code will appear here...'}</code>
                      {isTyping && <span className="typing-cursor">|</span>}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="action-area">
            <button className="get-code-btn" onClick={fetchCodeFromAI} disabled={!transcript || loading || isTyping}>
              <FaCode className="btn-icon" /> Get Code
            </button>
          </div>

          <section id="about" className="about-section">
            <h2 className="section-title">✨ The Engine Behind The Magic</h2>
            <div className="about-grid">
              <div className="about-card app-info-card">
                <span className="badge">THE WEB APP</span>
                <h3>EchoSyntax</h3>
                <p>Coding shouldn't be limited by how fast your fingers can type. EchoSyntax is a next-generation Voice-to-Code IDE that bridges the gap between human thought and machine logic. Just speak your algorithm, and watch our AI translate, explain, and execute it in real-time.</p>
              </div>
              <div className="about-card creators-card">
                <span className="badge">THE CREATORS</span>
                <h3>EchoMind Duo</h3>
                <div className="creators-list">
                  <div className="creator-item">👑 Niranjan Kumar J</div>
                  <div className="creator-item">👑 Pradeepa K R</div>
                </div>
              </div>
            </div>
            <div className="about-card tech-stack-card">
  <span className="badge">THE TECH STACK</span>
  <h3>Built With Industry Standards</h3>
  <div className="tech-grid">
    <div className="tech-item">🚀 Groq Cloud API (GPT-OSS)</div>
    <div className="tech-item">⚡ Python WebAssembly / Wandbox / Java VM</div>
    <div className="tech-item">⚛️ React.js & Node.js</div>
    <div className="tech-item">🎤 Web Speech API</div>
  </div>
</div>
          </section>
        </main>
      ) : (
        <div className="editor-workspace">
          <div className="workspace-header">
            <div className="workspace-title">
              <h2>💻 EchoSyntax Code Editor</h2>
              <p>Paste your generated code, select language, and run. Avoid secrets in code sent to cloud compilers.</p>
              <p><strong>NOTE:</strong> [To run JAVA code, make sure to change the class name as "Main" before execution.]</p>
            </div>
            <button className="close-workspace-btn" onClick={() => setShowEditorWorkspace(false)}>
               Back to AI
            </button>
          </div>

          <div className="editor-layout">
            <div className="editor-pane">
              <div className="pane-header">
                <span className="pane-title">Source Code</span>
                <select 
                  className="lang-selector" 
                  value={editorLang} 
                  onChange={(e) => {
                    setEditorLang(e.target.value);
                    setEditorOutput(''); 
                    setHtmlContent(''); 
                  }}
                >
                  <option value="python">Python</option>
                  <option value="java">Java</option>
                  <option value="cpp">C++</option>
                  <option value="c">C</option>
                  <option value="html">HTML / Web</option>
                </select>
                <button className="real-run-btn" onClick={executeCodeInEditor} disabled={!editorCode || isExecuting}>
                  <FaPlay style={{fontSize: '10px'}}/> {isExecuting ? "RUNNING..." : "RUN CODE"}
                </button>
              </div>
              <textarea
                className="native-textarea"
                value={editorCode}
                onChange={(e) => setEditorCode(e.target.value)}
                placeholder="// Paste or write your code here..."
                spellCheck="false"
              />
            </div>

            <div className="output-pane">
              <div className="pane-header">
                <span className="pane-title">
                  {editorLang === 'html' ? '🌐 Live Web Preview' : 'Terminal Output'}
                </span>
              </div>
              <div className="terminal-screen" style={editorLang === 'html' ? { padding: 0, background: '#fff' } : {}}>
                {editorLang === 'html' ? (
                  <iframe 
                    srcDoc={htmlContent || "<div style='font-family: sans-serif; padding: 20px; color: #666;'><h1>Run your HTML code to see preview...</h1></div>"} 
                    title="HTML Preview"
                    sandbox="allow-scripts" 
                    style={{ width: '100%', height: '100%', border: 'none' }} 
                  />
                ) : (
                  <pre><code>{editorOutput || "Output will be displayed here..."}</code></pre>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <footer className="app-footer">
        <div className="footer-content">
          <p>© 2026 EchoSyntax. All rights reserved.</p>
          <p className="footer-subtext">Built with 💻 and ❤️ by EchoMind Duo</p>
        </div>
      </footer>
    </div>
  );
}

export default App;
