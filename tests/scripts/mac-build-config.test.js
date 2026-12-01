const fs = require('fs');
const path = require('path');

describe('macOS Build Configuration & Entitlements', () => {
    const rootDir = path.resolve(__dirname, '../..');
    const packageJsonPath = path.join(rootDir, 'package.json');
    const entitlementsPath = path.join(rootDir, 'napture/build/entitlements.mac.plist');
    const entitlementsInheritPath = path.join(rootDir, 'napture/build/entitlements.mac.inherit.plist');
    const workflowPath = path.join(rootDir, '.github/workflows/release.yml');
    const publishScriptPath = path.join(rootDir, 'scripts/publish/ci-publish.sh');

    test('package.json specifies ad-hoc signing and entitlements for macOS', () => {
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        expect(pkg.build).toBeDefined();
        expect(pkg.build.mac).toBeDefined();
        expect(pkg.build.mac.identity).toBe('-');
        expect(pkg.build.mac.hardenedRuntime).toBe(false);
        expect(pkg.build.mac.gatekeeperAssess).toBe(false);
        expect(pkg.build.mac.entitlements).toBe('napture/build/entitlements.mac.plist');
        expect(pkg.build.mac.entitlementsInherit).toBe('napture/build/entitlements.mac.inherit.plist');
        expect(pkg.build.mac.target).toContain('dmg');
        expect(pkg.build.mac.target).toContain('zip');
    });

    test('macOS entitlements plist files exist and contain required security flags', () => {
        expect(fs.existsSync(entitlementsPath)).toBe(true);
        expect(fs.existsSync(entitlementsInheritPath)).toBe(true);

        const entitlementsContent = fs.readFileSync(entitlementsPath, 'utf8');
        expect(entitlementsContent).toContain('com.apple.security.cs.allow-jit');
        expect(entitlementsContent).toContain('com.apple.security.cs.allow-unsigned-executable-memory');
        expect(entitlementsContent).toContain('com.apple.security.cs.disable-library-validation');

        const inheritContent = fs.readFileSync(entitlementsInheritPath, 'utf8');
        expect(inheritContent).toContain('com.apple.security.inherit');
        expect(inheritContent).toContain('com.apple.security.cs.disable-library-validation');
    });

    test('release workflow packages macOS artifacts and uploads the update manifest', () => {
        expect(fs.existsSync(workflowPath)).toBe(true);
        const workflow = fs.readFileSync(workflowPath, 'utf8');
        expect(workflow).toContain('build-macos:');
        expect(workflow).toContain('runs-on: macos-latest');
        expect(workflow).toContain('npm run dist:mac');

        const publishScript = fs.readFileSync(publishScriptPath, 'utf8');
        expect(publishScript).toContain('napture-$VERSION-*-macos.dmg');
        expect(publishScript).toContain('napture-$VERSION-*-macos.zip');
        expect(publishScript).toContain('latest-mac.yml');
    });
});
