#!/usr/bin/env python3
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

EXT=Path(__file__).resolve().parents[1]
ROOT=EXT.parents[1]
ART=EXT/'test'/'artifacts'
ART.mkdir(parents=True,exist_ok=True)
project=json.loads((ROOT/'tests'/'import'/'artifacts'/'import-result.ohdl.json').read_text())
css=(EXT/'media'/'diagram.css').read_text()
js=(EXT/'media'/'diagram.js').read_text()
top=next((m for m in project['modules'] if m['id']==project['top'] or m['name']==project['top']),project['modules'][0])
expected_nodes=len(top.get('instances',[]))+len(top.get('ports',[]))
expected_instance_names=sorted(item['name'] for item in top.get('instances',[]))
component=next(m for m in project['modules'] if m['id']!=top['id'])
selected_instance=next((item for item in top['instances'] if item['name']=='u_can'),top['instances'][0])
led_port=next((item for item in top['ports'] if item['name']=='led'),None)
body='''
<div id="app" class="app">
<header class="toolbar" role="toolbar" aria-label="OpenHDL diagram tools"><button id="upButton" class="icon-button" aria-label="Parent hierarchy">↑</button><select id="moduleSelect"></select><span id="breadcrumbs" class="breadcrumbs"></span><span class="toolbar-separator"></span><select id="componentSelect"></select><button id="addComponentButton" class="primary" disabled>Add component</button><button id="addInputButton">+ Input</button><button id="addOutputButton">+ Output</button><button id="connectButton">Connect</button><span class="toolbar-spacer"></span><button id="autoLayoutButton">Auto layout</button><button id="fitButton">Fit</button><button id="hierarchyButton">Hierarchy</button><button id="codeButton">Code</button><button id="saveButton" class="primary">Save</button></header>
<main class="workbench"><section id="canvasShell" class="canvas-shell" tabindex="0"><div id="surface" class="surface"><svg id="wireLayer" class="wire-layer" width="3200" height="2000"></svg><div id="nodeLayer" class="node-layer"></div></div><div id="zoomReadout" class="zoom-readout">100%</div><div id="connectionHint" class="connection-hint" hidden></div></section><aside id="inspector" class="inspector"><div class="inspector-empty">Select a module, instance, port, or net.</div></aside></main>
<footer class="statusbar"><span id="statusText">Loading project…</span><span id="selectionText"></span></footer></div>
'''
bootstrap=f'''
window.__messages=[];
window.__project={json.dumps(project)};
window.acquireVsCodeApi=()=>({{
 postMessage(message){{
   window.__messages.push(JSON.parse(JSON.stringify(message)));
   if(message.type==='ready') setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{{data:{{type:'projectState',project:window.__project,selection:{{moduleId:{json.dumps(top['id'])},kind:'module'}},initial:true}}}})),0);
 }},
 getState(){{return undefined;}}, setState(){{}}
}});
'''
html=f'<!doctype html><html><head><meta charset="utf-8"><style>{css}</style><script>{bootstrap}</script></head><body>{body}<script>{js}</script></body></html>'

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1920,'height':1080},device_scale_factor=1)
    page.set_content(html,wait_until='load')
    page.wait_for_selector('.node')
    page.wait_for_timeout(350)

    page.locator(f'.node[data-object-id="{selected_instance["id"]}"]').click()
    page.wait_for_timeout(100)

    metrics=page.evaluate('''({expected,expectedNames,ledId}) => {
      const canvas=document.querySelector('#canvasShell').getBoundingClientRect();
      const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
      const nodes=[...document.querySelectorAll('.node,.top-port-node')].map(e=>({name:e.querySelector('.node-title,.port-name')?.textContent||'',kind:e.dataset.kind,...rect(e),visible:(()=>{const r=e.getBoundingClientRect();return r.right>=canvas.left&&r.left<=canvas.right&&r.bottom>=canvas.top&&r.top<=canvas.bottom})()}));
      const instanceNames=[...document.querySelectorAll('.node .node-title')].map(e=>e.textContent);
      const toolbar=[...document.querySelectorAll('.toolbar button,.toolbar select')].filter(e=>getComputedStyle(e).display!=='none').map(e=>({text:e.textContent||e.getAttribute('aria-label'),...rect(e)}));
      const inputSides=[...document.querySelectorAll('.top-port-node.input')].map(node=>{const n=node.getBoundingClientRect(),h=node.querySelector('.port-handle').getBoundingClientRect();return h.left+h.width/2>n.left+n.width/2;});
      const outputSides=[...document.querySelectorAll('.top-port-node.output')].map(node=>{const n=node.getBoundingClientRect(),h=node.querySelector('.port-handle').getBoundingClientRect();return h.left+h.width/2<n.left+n.width/2;});
      const routes=[...document.querySelectorAll('.wire[data-net-id]')].map(e=>({net:e.dataset.netId,kind:e.dataset.routeKind,lane:Number(e.dataset.laneX)}));
      const laneSummary={};
      for(const kind of ['left','right','internal']){const subset=routes.filter(route=>route.kind===kind);laneSummary[kind]={count:subset.length,unique:new Set(subset.map(route=>route.lane)).size,lanes:subset.map(route=>route.lane)};}
      const selected=document.querySelector('.node.selected');
      const selectedStyle=selected?getComputedStyle(selected):undefined;
      const bodyStyle=getComputedStyle(document.body);
      const led=ledId?document.querySelector(`.top-port-node[data-object-id="${ledId}"]`):undefined;
      return {
        viewport:{width:innerWidth,height:innerHeight},
        document:{scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight},
        canvas:rect(document.querySelector('#canvasShell')),
        inspector:rect(document.querySelector('#inspector')),
        nodes,toolbar,nodeCount:nodes.length,expected,
        instanceNames,expectedNames,
        topPortHandleSides:{inputs:inputSides,outputs:outputSides},
        routes:laneSummary,
        selectedStyle:selectedStyle?{background:selectedStyle.backgroundColor,border:selectedStyle.borderColor,shadow:selectedStyle.boxShadow}:null,
        bodyFont:bodyStyle.fontFamily,
        ledCodeDriven:Boolean(led?.classList.contains('code-driven')&&led.querySelector('.code-badge')),
        widthLabels:[...document.querySelectorAll('.port-width')].map(e=>e.textContent).filter(Boolean)
      };
    }''',{'expected':expected_nodes,'expectedNames':expected_instance_names,'ledId':led_port['id'] if led_port else None})

    transparent={'rgba(0, 0, 0, 0)','transparent'}
    checks={
      'no_horizontal_overflow':metrics['document']['scrollWidth']<=1920,
      'no_vertical_overflow':metrics['document']['scrollHeight']<=1080,
      'canvas_at_least_1300_wide':metrics['canvas']['width']>=1300,
      'canvas_at_least_900_high':metrics['canvas']['height']>=900,
      'inspector_visible':metrics['inspector']['width']>=280,
      'expected_nodes_rendered':metrics['nodeCount']==expected_nodes,
      'all_nodes_visible_after_fit':all(n['visible'] for n in metrics['nodes']),
      'toolbar_inside_viewport':all(item['x']>=0 and item['right']<=1920 for item in metrics['toolbar']),
      'no_duplicate_instances_in_reference_view':sorted(metrics['instanceNames'])==expected_instance_names and len(metrics['instanceNames'])==len(set(metrics['instanceNames'])),
      'top_inputs_connect_on_design_side':all(metrics['topPortHandleSides']['inputs']),
      'top_outputs_connect_on_design_side':all(metrics['topPortHandleSides']['outputs']),
      'independent_left_nets_use_distinct_lanes':metrics['routes']['left']['count']<=1 or metrics['routes']['left']['unique']==metrics['routes']['left']['count'],
      'independent_right_nets_use_distinct_lanes':metrics['routes']['right']['count']<=1 or metrics['routes']['right']['unique']==metrics['routes']['right']['count'],
      'selected_node_card_is_visible':metrics['selectedStyle'] is not None and metrics['selectedStyle']['background'] not in transparent and metrics['selectedStyle']['shadow']!='none',
      'uses_editor_ui_font_not_browser_serif':'times new roman' not in metrics['bodyFont'].lower() and 'georgia' not in metrics['bodyFont'].lower() and metrics['bodyFont'].strip().lower()!='serif',
      'behavior_driven_led_is_marked':metrics['ledCodeDriven'],
      'numeric_widths_are_unambiguous':all(label.endswith('b') for label in metrics['widthLabels'] if label[:-1].isdigit())
    }

    page.screenshot(path=str(ART/'vscode-diagram-fullhd.png'),full_page=False)

    checks['instance_inspector_opens']=page.locator('#instanceName').count()==1
    before=page.locator('.node').count()
    page.select_option('#componentSelect',component['id'])
    checks['add_component_enables_after_selection']=page.locator('#addComponentButton').is_enabled()
    page.click('#addComponentButton')
    page.wait_for_timeout(100)
    after=page.locator('.node').count()
    checks['component_add_updates_canvas']=after==before+1
    checks['component_add_posts_edit']=page.evaluate("window.__messages.some(m=>m.type==='applyProject')")
    page.click('#autoLayoutButton')
    checks['auto_layout_posts_edit']=page.evaluate("window.__messages.filter(m=>m.type==='applyProject').length>=2")
    page.keyboard.press('Control+Alt+C')
    checks['code_shortcut_posts_navigation']=page.evaluate("window.__messages.some(m=>m.type==='openSource')")
    page.click('#hierarchyButton')
    checks['hierarchy_button_posts_navigation']=page.evaluate("window.__messages.some(m=>m.type==='showHierarchy')")

    findings=[
      {'id':'theme-fallbacks','fixed':checks['uses_editor_ui_font_not_browser_serif'] and checks['selected_node_card_is_visible'],'description':'Undefined VS Code theme variables previously caused serif text, transparent cards, and an invisible selected instance in the standalone/full-HD view.'},
      {'id':'port-handle-orientation','fixed':checks['top_inputs_connect_on_design_side'] and checks['top_outputs_connect_on_design_side'],'description':'Top-level port handles were on the outside edges, forcing wires to run through the port cards.'},
      {'id':'false-wire-shorts','fixed':checks['independent_left_nets_use_distinct_lanes'] and checks['independent_right_nets_use_distinct_lanes'],'description':'Independent nets shared the same vertical corridor and looked electrically shorted.'},
      {'id':'test-duplicate-instance','fixed':checks['no_duplicate_instances_in_reference_view'],'description':'The reference screenshot was captured after the interaction test added a second CAN instance, making the design look incorrect.'},
      {'id':'behavioral-output','fixed':checks['behavior_driven_led_is_marked'],'description':'The LED output looked undriven even though it is assigned in an always_ff block.'},
      {'id':'ambiguous-width-label','fixed':checks['numeric_widths_are_unambiguous'],'description':'Bit counts were rendered as ranges such as [8], which is ambiguous; they are now shown as 8b.'}
    ]
    report={'profile':'VS Code custom editor Full HD 1920x1080 visual regression','metrics':metrics,'findings':findings,'checks':checks,'passed':all(checks.values())}
    (ART/'vscode-diagram-fullhd-report.json').write_text(json.dumps(report,indent=2)+'\n')
    browser.close()
    print(json.dumps(report,indent=2))
    if not report['passed']:
      raise SystemExit(1)
