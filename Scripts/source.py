"""Generate an AltStore Classic / SideStore feed from the actual release IPA."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import sys
from zipfile import ZipFile


def generate(ipa, repository, expected_version):
    site = f'https://github.com/{repository}'
    app = 'Payload/TabNest.app/'
    extension = app + 'PlugIns/TabNestExtension.appex/'
    with ZipFile(ipa) as package:
        info, plugin = [plistlib.loads(package.read(path + 'Info.plist')) for path in (app, extension)]
        for key in ('CFBundleShortVersionString', 'CFBundleVersion', 'SharedGroup'):
            if info[key] != plugin[key]:
                raise ValueError(f'App/extension mismatch: {key}')
        identifier = info['CFBundleIdentifier']
        version = info['CFBundleShortVersionString']
        if version != expected_version or plugin['CFBundleIdentifier'] != identifier + '.Extension':
            raise ValueError('Unexpected release version or extension ID')
        if info['SharedGroup'] != 'group.' + identifier or info['CFBundleSupportedPlatforms'] != ['iPhoneOS']:
            raise ValueError('Invalid App Group or device target')
        if plugin['NSExtension']['NSExtensionPointIdentifier'] != 'com.apple.Safari.web-extension':
            raise ValueError('Not a Safari web extension')
        manifest = json.loads(package.read(extension + 'manifest.json'))
        for resource in ['manager.html', manifest['action']['default_icon'], *manifest['background']['scripts'],
                         *manifest['content_scripts'][0]['js'], 'manager.css', 'manager.js', 'tabs.js']:
            package.getinfo(extension + resource)
    assets = f'{site}/releases/download/v{version}'
    icon = assets + '/icon.png'
    digest = hashlib.sha256(ipa.read_bytes()).hexdigest()
    description = 'Safari 标签页搜索、批量整理和工作区。重签安装请务必保留 Safari 扩展。'
    current = {
        'version': version, 'buildVersion': info['CFBundleVersion'],
        'date': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'localizedDescription': os.getenv('RELEASE_NOTES', '').strip() or description,
        'downloadURL': f'{assets}/{ipa.name}',
        'minOSVersion': info['MinimumOSVersion'], 'size': ipa.stat().st_size, 'sha256': digest,
    }
    listing = {
        'name': '页匣 · TabNest', 'bundleIdentifier': identifier, 'developerName': 'DeraDream',
        'subtitle': 'Safari 标签与工作区管理', 'localizedDescription': description,
        'iconURL': icon, 'tintColor': '087F73', 'category': 'utilities', 'versions': [current],
        'appPermissions': {'entitlements': [{'name': 'com.apple.security.application-groups'}], 'privacy': []},
        # Older clients read the current version's metadata directly from the app.
        'version': version, 'versionDate': current['date'], 'versionDescription': current['localizedDescription'],
        'downloadURL': current['downloadURL'], 'size': current['size'], 'screenshotURLs': [],
    }
    return {'name': 'TabNest · 页匣', 'identifier': identifier + '.source', 'website': site,
            'subtitle': 'DeraDream 的 Safari 工具', 'iconURL': icon, 'tintColor': '087F73',
            'apps': [listing], 'news': []}


if __name__ == '__main__':
    path = Path('dist/TabNest.ipa')
    source = generate(path, os.environ['GITHUB_REPOSITORY'], sys.argv[1])
    path.with_name('source.json').write_text(json.dumps(source, ensure_ascii=False, indent=2) + '\n')
    digest = source['apps'][0]['versions'][0]['sha256']
    path.with_name('SHA256SUMS').write_text(f'{digest}  {path.name}\n')
