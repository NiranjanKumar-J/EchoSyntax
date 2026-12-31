const { randomUUID } = require('node:crypto');
// Load the ESM SDK only on Java requests, keeping other endpoints independent.
const loadSandbox = async () => (await import('@vercel/sandbox')).Sandbox;
const { getQuotaCollection } = require('./quota');

const TEMPLATE_ID = 'java-jdk-template-v1';
const SNAPSHOT_TTL = 30 * 86400000;
const options = { resources: { vcpus: 1 }, region: 'iad1', persistent: false };

async function javaTemplate() {
    const col = await getQuotaCollection();
    const existing = await col.findOne({ _id: TEMPLATE_ID });
    if (existing?.snapshotId && +existing.snapshotExpiresAt > Date.now() + 300000) return existing.snapshotId;

    const owner = randomUUID();
    let claim;
    try {
        claim = await col.findOneAndUpdate(
            { _id: TEMPLATE_ID, $and: [
                { $or: [{ snapshotId: { $exists: false } }, { snapshotExpiresAt: { $lte: new Date(Date.now() + 300000) } }] },
                { $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lt: new Date() } }] }
            ] },
            { $set: { owner, leaseUntil: new Date(Date.now() + 240000) }, $unset: { snapshotId: '', snapshotExpiresAt: '' } },
            { upsert: true, returnDocument: 'after' }
        );
    } catch (error) {
        if (error.code !== 11000) throw error;
    }
    if (claim?.owner !== owner) {
        const error = new Error('Java setup is already in progress. Please try again shortly.');
        error.code = 'JAVA_SETUP_BUSY';
        throw error;
    }

    // Provision only trusted OS packages in a clean VM; never pass user code
    // or project secrets into the network-enabled provisioning environment.
    let template;
    let snapshotted = false;
    try {
        const Sandbox = await loadSandbox();
        template = await Sandbox.create({ ...options, image: 'vercel/sandbox/ubuntu', timeout: 160000, networkPolicy: 'allow-all' });
        const install = await template.runCommand({
            cmd: 'bash',
            args: ['-c', 'set -e; apt-get -o Acquire::Retries=1 update -qq; DEBIAN_FRONTEND=noninteractive apt-get -y -qq --no-install-recommends install openjdk-17-jdk-headless; javac -version; apt-get clean'],
            sudo: true
        });
        if (install.exitCode !== 0) {
            console.error('Java template install failed', (await install.stderr()).slice(-1000));
            throw new Error('Java runtime installation failed');
        }
        const snapshot = await template.snapshot({ expiration: SNAPSHOT_TTL });
        snapshotted = true;
        if (!snapshot.snapshotId) throw new Error('Java runtime snapshot unavailable');
        await col.updateOne({ _id: TEMPLATE_ID, owner }, {
            $set: { snapshotId: snapshot.snapshotId, snapshotExpiresAt: new Date(Date.now() + SNAPSHOT_TTL) },
            $unset: { owner: '', leaseUntil: '' }
        });
        return snapshot.snapshotId;
    } catch (error) {
        await col.updateOne({ _id: TEMPLATE_ID, owner }, {
            $set: { leaseUntil: new Date(Date.now() + 120000) }, $unset: { owner: '' }
        }).catch(() => {});
        throw error;
    } finally {
        if (template && !snapshotted) await template.stop().catch(() => {});
    }
}

async function runJava(code) {
    const snapshotId = await javaTemplate();
    let sandbox;
    try {
        // Independent, sealed VM per submission. No network, tokens or shared data.
        const Sandbox = await loadSandbox();
        sandbox = await Sandbox.create({
            ...options, source: { type: 'snapshot', snapshotId },
            timeout: 25000, networkPolicy: 'deny-all'
        });
        await sandbox.writeFiles([{ path: 'Main.java', content: Buffer.from(code, 'utf8') }]);
        const compiled = await sandbox.runCommand({
            cmd: 'bash',
            args: ['-c', 'cd /vercel/sandbox; ulimit -f 128; timeout -k 1s 8s javac -proc:none -J-Xmx128m Main.java >compile.log 2>&1; status=$?; head -c 65536 compile.log; exit "$status"']
        });
        if (compiled.exitCode !== 0) return {
            status: '1', compiler_error: (await compiled.stdout()).trim().slice(0, 65536) || 'Java compilation failed or timed out.'
        };
        const executed = await sandbox.runCommand({
            cmd: 'bash',
            args: ['-c', 'cd /vercel/sandbox; ulimit -f 128; timeout -k 1s 5s java -Xmx128m -XX:ActiveProcessorCount=1 -cp . Main </dev/null >run.log 2>&1; status=$?; head -c 65536 run.log; exit "$status"']
        });
        const result = (await executed.stdout()).slice(0, 65536);
        return executed.exitCode === 0 ? {
            status: '0', program_message: result || 'Program executed successfully (No output)'
        } : {
            status: '1', compiler_error: result || 'Execution failed or exceeded 5 seconds.'
        };
    } finally {
        if (sandbox) await sandbox.stop().catch(() => {});
    }
}

module.exports = { runJava };
