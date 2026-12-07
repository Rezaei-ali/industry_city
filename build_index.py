#!/usr/bin/env python3
"""Assemble the self-contained index.html from app.template.html + app.css + app.js + bundle.js.
All runtime code lives in editable source files; index.html is the deployable artifact.
"""
import base64
import os

BASE = os.path.dirname(os.path.abspath(__file__))
read = lambda n: open(os.path.join(BASE, n), encoding='utf-8').read()

def asset_uri(path, mime):
    with open(os.path.join(BASE, path), 'rb') as f:
        return f'data:{mime};base64,' + base64.b64encode(f.read()).decode('ascii')

html = read('app.template.html')
for ph, src in (('/*STYLE*/', 'app.css'), ('/*LOGIN_STYLE*/', 'login.css'),
                ('/*PHASE0_STYLE*/', 'phase0.css'), ('/*PHASE1A_STYLE*/', 'phase1a.css'),
                ('/*PHASE1B_STYLE*/', 'phase1b.css'), ('/*PHASE1C_STYLE*/', 'phase1c.css'),
                ('/*PHASE1D_STYLE*/', 'phase1d.css'),
                ('/*SAMPLE_DOCS*/', 'attachments.js'),
                ('/*BUNDLE*/', 'bundle.js'), ('/*CITY*/', 'city_data.js'),
                ('/*LIBRARY_CATALOG*/', 'library_catalog.js'),
                ('/*APP*/', 'app.js'), ('/*CITY_TOOLS*/', 'isfahan_tools.js'),
                ('/*PHASE0*/', 'phase0.js'),
                ('/*VENDOR_SHIM*/', 'vendor/shim.js'),
                ('/*VENDOR_FFLATE*/', 'vendor/fflate.iife.js'),
                ('/*VENDOR_TOGEO*/', 'vendor/togeo.iife.js'),
                ('/*VENDOR_SHP*/', 'vendor/shp.iife.js'),
                ('/*VENDOR_SHPWRITE*/', 'vendor/shpwrite.iife.js'),
                ('/*VENDOR_ACAD*/', 'vendor/acad.iife.js'),
                ('/*VENDOR_SQLJS*/', 'vendor/sqljs.iife.js'),
                ('/*VENDOR_SQLWASM*/', 'vendor/sql-wasm-base64.js'),
                ('/*PHASE1A*/', 'phase1a.js'),
                ('/*PHASE1B*/', 'phase1b.js'),
                ('/*PHASE1C*/', 'phase1c.js'),
                ('/*PHASE1D*/', 'phase1d.js'),
                ('/*LOGIN_SCRIPT*/', 'login.js')):
    if ph not in html:
        raise SystemExit(f'placeholder {ph} missing in app.template.html')
    html = html.replace(ph, read(src), 1)

for ph, path, mime in (
        ('__LOGIN_BG__', 'login_assets/loginBg.png', 'image/png'),
        ('__LOGIN_LOGO__', 'login_assets/logo.png', 'image/png'),
        ('__LOGIN_SAEE__', 'login_assets/saee-icon.png', 'image/png'),
        ('__LOGIN_FONT_REGULAR__', 'login_assets/Vazirmatn-UI-FD-Regular.woff2', 'font/woff2'),
        ('__LOGIN_FONT_MEDIUM__', 'login_assets/Vazirmatn-UI-FD-Medium.woff2', 'font/woff2'),
        ('__LOGIN_FONT_BLACK__', 'login_assets/Vazirmatn-UI-FD-Black.woff2', 'font/woff2')):
    if ph not in html:
        raise SystemExit(f'asset placeholder {ph} missing in built HTML')
    html = html.replace(ph, asset_uri(path, mime))

open(os.path.join(BASE, 'index.html'), 'w', encoding='utf-8', newline='\n').write(html)
print(f'index.html written: {len(html):,} chars')
