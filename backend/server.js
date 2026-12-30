require('dotenv').config();
const express = require('express');
const cors = require('cors');
const Groq = require('groq-sdk');
const axios = require('axios');
const { allowDemoRequest } = require('./quota');

const app = express();
app.use(express.json({ limit: '100kb' }));
const allowedOrigins = (process.env.FRONTEND_ORIGINS || 'http://localhost:5173').split(',').map(origin => origin.trim());
app.use(cors({ origin: allowedOrigins }));

app.get('/health', (_req, res) => {
    res.json({ status: 'ok', generationConfigured: Boolean(process.env.GROQ_API_KEY) });
});


const groq = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 20000, maxRetries: 0 }) : null;


app.post('/generate-code', async (req, res) => {
    try {
        const { userPrompt } = req.body || {};
        if (typeof userPrompt !== 'string' || !userPrompt.trim() || userPrompt.length > 8000) {
            return res.status(400).json({ error: 'Enter a prompt of 1–8000 characters.' });
        }
        if (!groq) return res.status(503).json({ error: 'Code generation is not configured.' });
        if (!await allowDemoRequest('generate', res)) return;
        
        const modelsToTry = [
            "llama-3.3-70b-versatile",
            "llama-3.1-8b-instant"
        ];

        let text = "";
        let success = false;

        const prompt = `You are an expert AI coding assistant. 
        User Request: "${userPrompt}"
        
        STRICT INSTRUCTIONS:
        1. CRITICAL: Understand and respond strictly in standard English only.
        2. Solve EXACTLY what the user asks.
        3. Write the exact, working code for the requested logic.
        4. Provide the exact expected console output.
        5. Explain the code in a short 2-line sentence in clear English.
        6. Escape all newlines (\\n) and double quotes (\\") inside string values so the JSON remains valid.
        
        Respond ONLY with this valid JSON structure:
        {
          "language": "Language Name",
          "code": "Complete working algorithmic code",
          "explanation": "Short clear explanation in English",
          "output": "Exact console output"
        }`;

        for (const modelName of modelsToTry) {
            try {
                console.log(`\n⏳ Fetching code from Groq... Trying: ${modelName}`);
                
                const chatCompletion = await groq.chat.completions.create({
                    messages: [
                        { role: "system", content: "You are a rigid bot that outputs strictly raw, perfectly valid JSON. No exceptions." },
                        { role: "user", content: prompt }
                    ],
                    model: modelName,
                    temperature: 0.1,
                    max_tokens: 2048,
                    response_format: { type: "json_object" } 
                });

                text = chatCompletion.choices[0]?.message?.content || "";
                success = true;
                console.log(`✅ Success! Code generated using ${modelName}`);
                break; 

            } catch (e) {
                console.log(`⚠️ Model ${modelName} failed. Reason: ${e.message}`);
            }
        }

        if (!success) {
            throw new Error("All fallback models failed boss!");
        }
        
        const parsedData = JSON.parse(text); 
        if (typeof parsedData.code !== 'string' || !parsedData.code.trim()) throw new Error('Invalid AI response');
        res.json({language: String(parsedData.language || 'Code'), code: parsedData.code, explanation: String(parsedData.explanation || ''), output: String(parsedData.output || '')});

    } catch (error) {
        console.error("\n❌ Final Error:", error.message);
        res.status(502).json({ error: "AI generation is temporarily unavailable." });
    }
});

app.post('/execute-code', async (req, res) => {
  try {
    console.log(`\n⏳ Executing code via Judge0 API...`);
    const { compiler, code } = req.body || {};
    if (typeof code !== 'string' || !code.trim() || code.length > 50000) {
        return res.status(400).json({ error: 'Enter code of 1–50000 characters.' });
    }

    const judge0Map = {
        'cpython-3.10.6': 71, 
        'nodejs-16.14.0': 63, 
        'openjdk-jdk-17.0.3+7': 62, 
        'gcc-12.1.0': 54,     
        'gcc-12.1.0-c': 50    
    };

    if (!Object.hasOwn(judge0Map, compiler)) return res.status(400).json({ error: 'Unsupported language.' });
    const languageId = judge0Map[compiler];
    if (!await allowDemoRequest('execute', res)) return;

    const response = await axios.post('https://ce.judge0.com/submissions?base64_encoded=false&wait=true', {
        source_code: code,
        language_id: languageId,
        enable_network: false,
        cpu_time_limit: 2,
        wall_time_limit: 5,
        memory_limit: 128000,
        max_file_size: 1024
    }, { timeout: 25000 });

    const outputData = response.data;

    if (outputData.stderr || outputData.compile_output || outputData.status?.id !== 3) {
        res.json({
            status: '1',
            compiler_error: outputData.compile_output || outputData.stderr || outputData.message || outputData.status?.description || 'Execution did not complete'
        });
    } else {
        res.json({
            status: '0',
            program_message: outputData.stdout || 'Program executed successfully (No output)'
        });
    }
    
    console.log(`✅ Execution complete!`);

  } catch (error) {
    console.error("Compiler Backend Error:", error.message);
    res.status(502).json({ error: "Compiler service is temporarily unavailable." });
  }
});

const PORT = process.env.PORT || 5000;
if (require.main === module && !process.env.VERCEL) {
    app.listen(PORT, () => console.log(`EchoSyntax Backend Server running on port ${PORT}`));
}

module.exports = app;
