module.exports = {
    apps: [{
        name: 'mac-simcom-monitor',
        cwd: __dirname,
        script: './server.cjs',
        instances: 1,
        watch: false
    }]
};
