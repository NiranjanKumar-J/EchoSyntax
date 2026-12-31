require('dotenv').config();
const express = require('express');
const cors = require('cors');
const Groq = require('groq-sdk');
const axios = require('axios');
const { allowDemoRequest } = require('./quota');
const { runJava } = require('./javaRunner');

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
            "openai/gpt-oss-20b",
            "openai/gpt-oss-120b"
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
                    max_completion_tokens: 3072,
                    reasoning_effort: "low",
                    response_format: { type: "json_object" } 
                });

                text = chatCompletion.choices[0]?.message?.content || "";
                success = true;
                console.log(`✅ Success! Code generated using ${modelName}`);
                break; 

            } catch (e) {
                console.log(`Model ${modelName} failed (status ${e.status || "unknown"})`);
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

let compilerCatalog = null;
let compilerCatalogExpires = 0;
const wandboxLanguages = {
    'cpython-3.10.6': { language: 'Python', prefix: 'cpython' },
    'nodejs-16.14.0': { language: 'JavaScript', prefix: 'nodejs' },
    'openjdk-jdk-17.0.3+7': { language: 'Java', prefix: 'openjdk' },
    'gcc-12.1.0': { language: 'C++', prefix: 'gcc' },
    'gcc-12.1.0-c': { language: 'C', prefix: 'gcc' }
};
async function runWandbox(compiler, code) {
    if (!compilerCatalog || Date.now() >= compilerCatalogExpires) {
        const list = await axios.get('https://wandbox.org/api/list.json', { timeout: 5000 });
        if (!Array.isArray(list.data)) throw new Error('Compiler catalog unavailable');
        compilerCatalog = list.data;
        compilerCatalogExpires = Date.now() + 6 * 3600000;
    }
    const wanted = wandboxLanguages[compiler];
    const candidates = compilerCatalog.filter(entry =>
        typeof entry.name === 'string' &&
        String(entry.language).toLowerCase() === wanted.language.toLowerCase() &&
        !/head|nightly|snapshot|experimental/i.test(entry.name)
    );
    const preferred = candidates.filter(entry => entry.name.toLowerCase().includes(wanted.prefix));
    const java17 = wanted.language === 'Java' ? preferred.filter(entry => /(?:^|[-_])17(?:[.\-+]|$)/.test(entry.name)) : [];
    const selected = (java17.length ? java17 : preferred.length ? preferred : candidates)
        .sort((a,b) => b.name.localeCompare(a.name, 'en', { numeric: true }))[0];
    if (!selected) throw new Error('No compatible compiler available');
    const response = await axios.post('https://wandbox.org/api/compile.json', {
        compiler: selected.name, code, stdin: '', save: false
    }, { timeout: wanted.language === 'Java' ? 40000 : 18000 });
    const result = response.data;
    if (String(result.status) === '0' && !result.signal) return {
        status: '0', program_message: String(result.program_output || result.program_message || 'Program executed successfully (No output)').slice(0,65536)
    };
    return {
        status: '1', compiler_error: String(result.compiler_message || result.program_message || result.signal || 'Program execution failed').slice(0,65536)
    };
}

app.post('/execute-code', async (req, res) => {
  try {
    console.log('Executing code via configured cloud compiler');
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
    if (compiler === 'openjdk-jdk-17.0.3+7' && process.env.VERCEL && !process.env.JUDGE0_API_URL) {
        if (!await allowDemoRequest('java', res)) return;
        return res.json(await runJava(code));
    }
    if (!process.env.JUDGE0_API_URL) {
        return res.json(await runWandbox(compiler, code));
    }

    const compilerBase = (process.env.JUDGE0_API_URL || 'https://ce.judge0.com').replace(/\/$/, '');
    const headers = process.env.JUDGE0_AUTH_TOKEN ? { 'X-Auth-Token': process.env.JUDGE0_AUTH_TOKEN } : {};
    const submitted = await axios.post(compilerBase + '/submissions', {
        source_code: Buffer.from(code, 'utf8').toString('base64'),
        language_id: languageId,
        enable_network: false,
        cpu_time_limit: 2,
        wall_time_limit: 5,
        memory_limit: 128000,
        max_file_size: 1024
    }, { params: { base64_encoded: true, wait: false }, headers, timeout: 8000 });
    const token = submitted.data?.token;
    if (typeof token !== 'string' || !token) throw new Error('Compiler did not return a submission token');
    let outputData;
    for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 750));
        const response = await axios.get(compilerBase + '/submissions/' + encodeURIComponent(token), {
            params: { base64_encoded: true, fields: 'stdout,stderr,compile_output,message,status' },
            headers, timeout: 3000
        });
        outputData = response.data;
        if (outputData.status?.id > 2) break;
    }
    if (!outputData || !outputData.status || outputData.status.id <= 2) {
        return res.status(504).json({error: 'Compiler timed out. Try a shorter program.'});
    }
    for (const field of ['stdout', 'stderr', 'compile_output', 'message']) {
        if (typeof outputData[field] === 'string') outputData[field] = Buffer.from(outputData[field], 'base64').toString('utf8');
    }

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
    if (error.code === "JAVA_SETUP_BUSY") return res.status(503).json({ error: error.message });
    res.status(502).json({ error: "Compiler service is temporarily unavailable." });
  }
});

const PORT = process.env.PORT || 5000;
if (require.main === module && !process.env.VERCEL) {
    app.listen(PORT, () => console.log(`EchoSyntax Backend Server running on port ${PORT}`));
}

module.exports = app;
