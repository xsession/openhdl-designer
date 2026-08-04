(() => {
  'use strict';
  const vscode = acquireVsCodeApi();
  const SURFACE_WIDTH = 3200;
  const SURFACE_HEIGHT = 2000;
  const $ = id => document.getElementById(id);
  const ui = {
    canvas: $('canvasShell'), surface: $('surface'), nodes: $('nodeLayer'), wires: $('wireLayer'), inspector: $('inspector'),
    moduleSelect: $('moduleSelect'), componentSelect: $('componentSelect'), breadcrumbs: $('breadcrumbs'), status: $('statusText'), selection: $('selectionText'),
    connect: $('connectButton'), connectionHint: $('connectionHint'), zoom: $('zoomReadout')
  };
  const state = {
    project: undefined,
    projectUri: '',
    moduleId: '',
    selection: undefined,
    navigation: [],
    zoom: 0.85,
    pan: {x: 28, y: 28},
    connectSource: undefined,
    dragging: undefined,
    panning: undefined,
    spaceHeld: false,
    applying: false
  };

  function id(prefix='id') {
    const value = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return `${prefix}-${value}`;
  }
  function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function modules() { return state.project?.modules ?? []; }
  function findModule(value) { return modules().find(module => module.id === value || module.name === value); }
  function currentModule() { return findModule(state.moduleId) ?? findModule(state.project?.top) ?? modules()[0]; }
  function selectedInstance() {
    const module = currentModule();
    return state.selection?.kind === 'instance' ? module?.instances.find(instance => instance.id === state.selection.objectId) : undefined;
  }
  function setStatus(text, isError=false) { ui.status.textContent = text; ui.status.style.color = isError ? 'var(--vscode-errorForeground)' : ''; }
  function notify(message, level='info') { vscode.postMessage({type:'notify', message, level}); }
  function postSelection() {
    if(!state.selection) return;
    vscode.postMessage({type:'selectionChanged', selection:state.selection});
    renderSelectionStatus();
  }
  function commit(reason='Diagram updated') {
    if(!state.project) return;
    state.project.revision = (Number(state.project.revision) || 0) + 1;
    vscode.postMessage({type:'applyProject', project:state.project});
    setStatus(reason);
  }

  function initializeProject(project, selection, initial) {
    const previousModule = state.moduleId;
    state.project = clone(project);
    if(selection?.moduleId && findModule(selection.moduleId)) {
      state.moduleId = selection.moduleId;
      state.selection = selection;
    } else if(previousModule && findModule(previousModule)) {
      state.moduleId = previousModule;
    } else {
      state.moduleId = findModule(state.project.top)?.id ?? modules()[0]?.id ?? '';
      state.selection = {moduleId:state.moduleId, kind:'module'};
    }
    if(initial || !state.navigation.length || !state.navigation.some(item => item.moduleId === state.moduleId)) {
      const module = currentModule();
      state.navigation = module ? [{moduleId:module.id,label:module.name}] : [];
    }
    render();
    if(initial) requestAnimationFrame(fitDiagram);
  }

  function render() {
    if(!state.project) return;
    const module = currentModule();
    if(!module) { setStatus('Project has no design units.', true); return; }
    state.moduleId = module.id;
    renderToolbar(module);
    renderNodes(module);
    renderInspector(module);
    renderSelectionStatus();
    applyTransform();
    requestAnimationFrame(() => renderWires(module));
    setStatus(`${state.project.name} | ${module.name} | ${module.instances.length} instances | ${module.nets.length} nets`);
  }

  function renderToolbar(module) {
    const sorted = [...modules()].sort((a,b) => a.name.localeCompare(b.name));
    const previousComponent = ui.componentSelect.value;
    ui.moduleSelect.innerHTML = sorted.map(item => `<option value="${esc(item.id)}" ${item.id===module.id?'selected':''}>${esc(item.name)} | ${esc(item.language)}</option>`).join('');
    ui.componentSelect.innerHTML = `<option value="">Select component...</option>` + sorted.map(item => `<option value="${esc(item.id)}">${esc(item.name)} | ${esc(item.library ?? 'work')}</option>`).join('');
    if(previousComponent && findModule(previousComponent)) ui.componentSelect.value = previousComponent;
    $('addComponentButton').disabled = !ui.componentSelect.value;
    ui.breadcrumbs.innerHTML = state.navigation.map((item,index) => `${index?'<span>></span>':''}<button data-index="${index}" title="Open ${esc(item.label)}">${esc(item.label)}</button>`).join('');
    ui.breadcrumbs.querySelectorAll('button').forEach(button => button.addEventListener('click', () => navigateToIndex(Number(button.dataset.index))));
    $('upButton').disabled = state.navigation.length <= 1;
    ui.connect.classList.toggle('active', Boolean(state.connectSource));
    ui.canvas.classList.toggle('connecting', Boolean(state.connectSource));
    ui.connectionHint.hidden = !state.connectSource;
    if(state.connectSource) ui.connectionHint.textContent = `Connect from ${endpointLabel(module,state.connectSource)} - select a destination port, or press Escape to cancel.`;
  }

  function renderNodes(module) {
    ui.nodes.replaceChildren();
    module.instances.forEach((instance,index) => { if(!instance.position) instance.position={x:390+(index%4)*310,y:90+Math.floor(index/4)*210}; });
    const inputs = module.ports.filter(port => port.direction === 'input' || port.direction === 'inout');
    const outputs = module.ports.filter(port => port.direction === 'output');
    const instanceRight = module.instances.reduce((maximum,instance)=>Math.max(maximum,instance.position.x+250),790);
    const outputX = Math.min(SURFACE_WIDTH-205,Math.max(1120,instanceRight+250));
    inputs.forEach((port,index) => ui.nodes.appendChild(createTopPort(module,port,{x:40,y:82+index*64},'input')));
    outputs.forEach((port,index) => ui.nodes.appendChild(createTopPort(module,port,{x:outputX,y:82+index*64},'output')));
    module.instances.forEach(instance => ui.nodes.appendChild(createInstanceNode(module,instance)));
  }

  function createTopPort(module,port,position,side) {
    const node=document.createElement('div');
    const codeDriven=isCodeDrivenPort(module,port);
    const connected=isEndpointConnected(module,{portId:port.id});
    node.className=`top-port-node ${side}${codeDriven?' code-driven':''}${!connected&&!codeDriven?' unconnected':''}${state.selection?.kind==='port'&&state.selection.objectId===port.id?' selected':''}`;
    node.style.left=`${position.x}px`; node.style.top=`${position.y}px`;
    node.dataset.kind='port'; node.dataset.objectId=port.id;
    const handle=portHandle(module,undefined,port);
    const label=document.createElement('span');label.className='port-name';label.textContent=port.name;label.title=`${port.direction} ${port.type}${formatWidth(port.width)?` ${formatWidth(port.width)}`:''}${codeDriven?' - driven by behavioral HDL':''}`;
    const badge=document.createElement('span');badge.className='io-badge';badge.textContent=port.direction;
    if(codeDriven) {
      const code=document.createElement('span');code.className='code-badge';code.textContent='HDL';code.title='This port is assigned by preserved behavioral HDL.';
      if(side==='input') node.append(badge,label,code,handle); else node.append(handle,code,label,badge);
    } else if(side==='input') node.append(badge,label,handle); else node.append(handle,label,badge);
    node.addEventListener('click', event => {if(event.target===handle)return;select({moduleId:module.id,objectId:port.id,kind:'port'});});
    node.addEventListener('dblclick', () => vscode.postMessage({type:'openSource',selection:{moduleId:module.id,objectId:port.id,kind:'port'}}));
    return node;
  }

  function formatWidth(width) {
    const value=String(width??'').trim();
    if(!value || value==='1') return '';
    if(/^\d+$/.test(value)) return `${value}b`;
    return value.startsWith('[')||value.startsWith('(')?value:`[${value}]`;
  }

  function isEndpointConnected(module,endpoint) {
    return module.nets.some(net=>endpointEquals(net.from,endpoint)||net.to.some(target=>endpointEquals(target,endpoint)));
  }

  function isCodeDrivenPort(module,port) {
    if(port.direction!=='output'&&port.direction!=='inout') return false;
    const escaped=port.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const assignment=new RegExp(`\\b${escaped}\\s*(?:<=|(?<![=!<>])=(?!=))`,'m');
    return (module.textBlocks??[]).some(block=>assignment.test(block.content??''));
  }

  function connectionStatus(module,instance,port) {
    const endpoint={instanceId:instance.id,portId:port.id};
    if(isEndpointConnected(module,endpoint)) return {kind:'connected',label:'',title:''};
    const expression=instance.connections?.[port.name];
    if(expression===undefined || expression===null || String(expression).trim()==='') return {kind:'open',label:'open',title:'This port is explicitly open or has no connection.'};
    const value=String(expression).trim();
    const identifier=/^[A-Za-z_$][\w$]*$/.test(value);
    const usedByHdl=identifier && behaviorUsesIdentifier(module,value);
    if(usedByHdl) return {kind:'hdl',label:'HDL',title:`Connected through local signal ${value}, used by behavioral HDL.`};
    return {kind:'expression',label:identifier?'local':'expr',title:`Source expression: ${value}`};
  }

  function behaviorUsesIdentifier(module,name) {
    const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const reference=new RegExp(`\\b${escaped}\\b`);
    return (module.textBlocks??[]).some(block=>{
      const content=String(block.content??'')
        .replace(/^\s*(?:logic|wire|reg|bit|integer|time)\b[^;]*;\s*$/gmi,'')
        .replace(/^\s*(?:signal|variable|constant)\s+[^:;]+:[^;]*;\s*$/gmi,'');
      return reference.test(content);
    });
  }

  function createInstanceNode(module,instance) {
    const node=document.createElement('article');
    node.className=`node${state.selection?.kind==='instance'&&state.selection.objectId===instance.id?' selected':''}`;
    node.style.left=`${instance.position.x}px`;node.style.top=`${instance.position.y}px`;
    node.dataset.kind='instance';node.dataset.objectId=instance.id;
    const header=document.createElement('header');header.className='node-header';
    const title=document.createElement('span');title.className='node-title';title.textContent=instance.name;title.title=instance.name;
    const type=document.createElement('span');type.className='node-type';type.textContent=instance.module;type.title=instance.module;
    header.append(title,type);node.appendChild(header);
    const body=document.createElement('div');body.className='node-body';
    const left=document.createElement('div');left.className='port-column left';
    const right=document.createElement('div');right.className='port-column right';
    for(const port of instance.ports ?? []) {
      const status=connectionStatus(module,instance,port);
      const row=document.createElement('div');row.className=`port-row ${status.kind}`;row.title=`${port.direction} ${port.type}${formatWidth(port.width)?` ${formatWidth(port.width)}`:''}${status.title?` - ${status.title}`:''}`;
      const handle=portHandle(module,instance,port,status);
      const name=document.createElement('span');name.className='port-name';name.textContent=port.name;
      const width=document.createElement('span');width.className='port-width';width.textContent=formatWidth(port.width);
      row.append(handle,name,width);
      if(status.label){const marker=document.createElement('span');marker.className=`port-status ${status.kind}`;marker.textContent=status.label;marker.title=status.title;row.appendChild(marker);}
      if(port.direction==='output') right.appendChild(row); else left.appendChild(row);
    }
    body.append(left,right);node.appendChild(body);
    node.addEventListener('click', event => {if(event.target.closest('.port-handle'))return;select({moduleId:module.id,objectId:instance.id,kind:'instance'});});
    node.addEventListener('dblclick', event => {if(event.target.closest('.port-handle'))return;enterInstance(instance);});
    header.addEventListener('pointerdown', event => startNodeDrag(event,node,instance,module));
    return node;
  }

  function portHandle(module,instance,port,status) {
    const handle=document.createElement('button');
    const statusClass=status?.kind&&status.kind!=='connected'?` ${status.kind}`:'';
    handle.className=`port-handle${port.direction==='inout'?' inout':''}${statusClass}`;
    handle.type='button';
    handle.setAttribute('aria-label',`${instance?instance.name+'.':''}${port.name}`);
    handle.dataset.endpoint=endpointKey(instance?.id,port.id);
    handle.dataset.portName=port.name;
    handle.title=`${instance?instance.name+'.':''}${port.name}: ${port.direction} ${port.type}${formatWidth(port.width)?` ${formatWidth(port.width)}`:''}${status?.title?` - ${status.title}`:''}`;
    if(state.connectSource && endpointEquals(state.connectSource,{instanceId:instance?.id,portId:port.id})) handle.classList.add('connect-source');
    handle.addEventListener('click', event => {event.stopPropagation();handlePortClick(module,{instanceId:instance?.id,portId:port.id});});
    return handle;
  }

  function endpointKey(instanceId,portId) { return instanceId ? `${instanceId}:${portId}` : `top:${portId}`; }
  function endpointEquals(a,b) { return Boolean(a&&b&&a.instanceId===b.instanceId&&a.portId===b.portId); }
  function endpointInfo(module,endpoint) {
    if(endpoint.instanceId) {
      const instance=module.instances.find(item=>item.id===endpoint.instanceId);
      const port=instance?.ports.find(item=>item.id===endpoint.portId || item.name===endpoint.portId);
      return instance&&port?{instance,port,top:false}:undefined;
    }
    const port=module.ports.find(item=>item.id===endpoint.portId || item.name===endpoint.portId);
    return port?{port,top:true}:undefined;
  }
  function endpointLabel(module,endpoint) {
    const info=endpointInfo(module,endpoint);
    return info ? `${info.instance?info.instance.name+'.':''}${info.port.name}` : endpointKey(endpoint.instanceId,endpoint.portId);
  }
  function sourceLike(info) { return info ? (info.top ? info.port.direction!=='output' : info.port.direction!=='input') : false; }

  function handlePortClick(module,endpoint) {
    if(!state.connectSource) {
      state.connectSource=endpoint;
      renderToolbar(module);
      requestAnimationFrame(()=>highlightConnectSource(endpoint));
      return;
    }
    if(endpointEquals(state.connectSource,endpoint)) { cancelConnection();return; }
    let from=state.connectSource; let to=endpoint;
    const first=endpointInfo(module,from), second=endpointInfo(module,to);
    if(!sourceLike(first) && sourceLike(second)) [from,to]=[to,from];
    else if(sourceLike(first)===sourceLike(second)) notify('The selected port directions are ambiguous. OpenHDL kept the first port as the source; verify the resulting net.','warning');
    const existing=module.nets.find(net=>endpointEquals(net.from,from));
    if(existing) {
      if(!existing.to.some(item=>endpointEquals(item,to))) existing.to.push(to);
    } else {
      const base=endpointInfo(module,from)?.port.name || 'net';
      const used=new Set(module.nets.map(net=>net.name));
      let name=base;let suffix=1;while(used.has(name))name=`${base}_${suffix++}`;
      module.nets.push({id:id('net'),name,from,to:[to],type:endpointInfo(module,from)?.port.type,width:endpointInfo(module,from)?.port.width});
    }
    synchronizeConnectionExpression(module,from,existing?.name);
    synchronizeConnectionExpression(module,to,existing?.name);
    state.connectSource=undefined;
    commit('Connected ports');
    render();
  }

  function synchronizeConnectionExpression(module,endpoint,preferredName) {
    if(!endpoint.instanceId)return;
    const instance=module.instances.find(item=>item.id===endpoint.instanceId);if(!instance)return;
    const port=instance.ports.find(item=>item.id===endpoint.portId || item.name===endpoint.portId);if(!port)return;
    const net=preferredName ?? module.nets.find(item=>endpointEquals(item.from,endpoint)||item.to.some(target=>endpointEquals(target,endpoint)))?.name;
    instance.connections={...(instance.connections??{}),[port.name]:net??port.name};
  }

  function cancelConnection() { state.connectSource=undefined;renderToolbar(currentModule());requestAnimationFrame(render); }
  function highlightConnectSource(endpoint) { ui.nodes.querySelector(`[data-endpoint="${cssEscape(endpointKey(endpoint.instanceId,endpoint.portId))}"]`)?.classList.add('connect-source'); }
  function cssEscape(value) { return globalThis.CSS?.escape ? CSS.escape(value) : value.replace(/[^A-Za-z0-9_-]/g,'\\$&'); }

  function renderWires(module) {
    ui.wires.replaceChildren();
    const handles=new Map();
    ui.nodes.querySelectorAll('.port-handle').forEach(handle=>handles.set(handle.dataset.endpoint,worldCenter(handle)));
    const routes=[];
    for(const net of module.nets) {
      const start=handles.get(endpointKey(net.from.instanceId,net.from.portId));
      if(!start) continue;
      const ends=net.to.map(target=>({target,point:handles.get(endpointKey(target.instanceId,target.portId))})).filter(item=>item.point);
      if(!ends.length) continue;
      const kind=!net.from.instanceId?'left':ends.every(item=>!item.target.instanceId)?'right':'internal';
      routes.push({net,start,ends,kind,laneX:0});
    }
    assignRouteLanes(routes.filter(route=>route.kind==='left'),'left');
    assignRouteLanes(routes.filter(route=>route.kind==='right'),'right');
    assignRouteLanes(routes.filter(route=>route.kind==='internal'),'internal');
    for(const route of routes) drawRoute(module,route);
  }

  function assignRouteLanes(routes,kind) {
    routes.sort((a,b)=>a.start.y-b.start.y||a.net.name.localeCompare(b.net.name));
    if(!routes.length) return;
    if(kind==='left') {
      const sourceEdge=Math.max(...routes.map(route=>route.start.x));
      const targetEdge=Math.min(...routes.flatMap(route=>route.ends.map(item=>item.point.x)));
      const room=Math.max(80,targetEdge-sourceEdge-80);
      const step=Math.max(18,Math.min(30,room/(routes.length+1)));
      routes.forEach((route,index)=>{route.laneX=Math.min(targetEdge-44,sourceEdge+48+step*(index+1));});
      return;
    }
    if(kind==='right') {
      const sourceEdge=Math.max(...routes.map(route=>route.start.x));
      const targetEdge=Math.min(...routes.flatMap(route=>route.ends.map(item=>item.point.x)));
      const room=Math.max(80,targetEdge-sourceEdge-80);
      const step=Math.max(18,Math.min(30,room/(routes.length+1)));
      routes.forEach((route,index)=>{route.laneX=Math.max(sourceEdge+44,targetEdge-48-step*(index+1));});
      return;
    }
    routes.forEach((route,index)=>{
      const averageEnd=route.ends.reduce((sum,item)=>sum+item.point.x,0)/route.ends.length;
      const offset=((index%5)-2)*18;
      route.laneX=Math.round((route.start.x+averageEnd)/2+offset);
    });
  }

  function drawRoute(module,route) {
    const {net,start,ends,kind,laneX}=route;
    const ys=[start.y,...ends.map(item=>item.point.y)];
    const minY=Math.min(...ys),maxY=Math.max(...ys);
    const segments=[`M ${start.x} ${start.y} H ${laneX}`];
    if(maxY!==minY) segments.push(`M ${laneX} ${minY} V ${maxY}`);
    for(const item of ends) segments.push(`M ${laneX} ${item.point.y} H ${item.point.x}`);
    const pathData=segments.join(' ');
    const bus=Boolean(net.width&&net.width!=='1');
    const selected=state.selection?.kind==='net'&&state.selection.objectId===net.id;
    const attributes={d:pathData,'data-net-id':net.id,'data-route-kind':kind,'data-lane-x':String(Math.round(laneX))};
    const hit=svg('path',{...attributes,class:'wire-hit'});
    const line=svg('path',{...attributes,class:`wire${bus?' bus':''}${selected?' selected':''}`});
    const selectNet=event=>{event.stopPropagation();select({moduleId:module.id,objectId:net.id,kind:'net'});};
    hit.addEventListener('click',selectNet);line.addEventListener('click',selectNet);
    ui.wires.append(hit,line);
    if(ends.length>1) {
      const branchYs=[...new Set(ys.map(value=>Math.round(value)))];
      for(const y of branchYs) ui.wires.appendChild(svg('circle',{cx:String(laneX),cy:String(y),r:bus?'4':'3',class:`wire-junction${bus?' bus':''}`}));
    }
    const horizontalLength=Math.abs(laneX-start.x);
    const labelX=horizontalLength>=90?(start.x+laneX)/2:laneX+(laneX>=start.x?10:-10);
    const label=svg('text',{x:String(Math.round(labelX)),y:String(Math.round(start.y-8)),class:'wire-label','text-anchor':horizontalLength>=90?'middle':laneX>=start.x?'start':'end'});
    label.textContent=net.name;
    ui.wires.appendChild(label);
  }
  function svg(name,attributes) { const node=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value);return node; }
  function worldCenter(element) {
    let x=element.offsetWidth/2,y=element.offsetHeight/2,current=element;
    while(current&&current!==ui.surface){x+=current.offsetLeft;y+=current.offsetTop;current=current.offsetParent;}
    return {x,y};
  }

  function renderInspector(module) {
    const selection=state.selection;
    if(!selection || selection.moduleId!==module.id || !selection.objectId) return renderModuleInspector(module);
    if(selection.kind==='instance') {
      const instance=module.instances.find(item=>item.id===selection.objectId);
      return instance?renderInstanceInspector(module,instance):renderModuleInspector(module);
    }
    if(selection.kind==='port') {
      const port=module.ports.find(item=>item.id===selection.objectId);
      return port?renderPortInspector(module,port):renderModuleInspector(module);
    }
    if(selection.kind==='net') {
      const net=module.nets.find(item=>item.id===selection.objectId);
      return net?renderNetInspector(module,net):renderModuleInspector(module);
    }
    renderModuleInspector(module);
  }

  function renderModuleInspector(module) {
    ui.inspector.innerHTML=`<h2>Design unit</h2>
      <div class="field"><label>Name</label><input id="moduleName" value="${esc(module.name)}"></div>
      <div class="field"><label>Language</label><select id="moduleLanguage"><option value="systemverilog">SystemVerilog</option><option value="verilog">Verilog</option><option value="vhdl">VHDL</option></select></div>
      <div class="field"><label>Description</label><textarea id="moduleDescription">${esc(module.description??'')}</textarea></div>
      <h3>Structure</h3><div class="connection-list"><div><span>Ports</span><span>${module.ports.length}</span></div><div><span>Instances</span><span>${module.instances.length}</span></div><div><span>Nets</span><span>${module.nets.length}</span></div></div>
      <div class="inspector-actions"><button id="moduleCode" class="primary">Open HDL</button><button id="moduleLayout">Auto layout</button></div>`;
    $('moduleLanguage').value=module.language;
    $('moduleName').addEventListener('change',event=>{
      const next=event.target.value.trim();if(!next)return;
      const previous=module.name;module.name=next;
      if(state.project.top===previous)state.project.top=next;
      for(const owner of modules())for(const instance of owner.instances)if(instance.module===previous)instance.module=next;
      state.navigation=state.navigation.map(item=>item.moduleId===module.id?{...item,label:next}:item);commit('Renamed design unit');render();
    });
    $('moduleLanguage').addEventListener('change',event=>{module.language=event.target.value;commit('Changed HDL language');render();});
    $('moduleDescription').addEventListener('change',event=>{module.description=event.target.value;commit('Updated description');});
    $('moduleCode').addEventListener('click',()=>openSource({moduleId:module.id,kind:'module'}));
    $('moduleLayout').addEventListener('click',autoLayout);
  }

  function renderInstanceInspector(module,instance) {
    const componentOptions=modules().map(item=>`<option value="${esc(item.id)}" ${item.name===instance.module||item.id===instance.module?'selected':''}>${esc(item.name)}</option>`).join('');
    const parameters=Object.entries(instance.parameters??{}).map(([name,value])=>`<div class="parameter-row"><input value="${esc(name)}" data-parameter-name="${esc(name)}" readonly><input value="${esc(value)}" data-parameter-value="${esc(name)}"></div>`).join('') || '<div class="inspector-empty">No parameters or generics.</div>';
    const connections=Object.entries(instance.connections??{}).map(([name,value])=>`<div><span>${esc(name)}</span><span>${esc(value)}</span></div>`).join('') || '<div class="inspector-empty">No source expressions recorded.</div>';
    ui.inspector.innerHTML=`<h2>Instance</h2>
      <div class="field"><label>Instance name</label><input id="instanceName" value="${esc(instance.name)}"></div>
      <div class="field"><label>Component</label><select id="instanceModule">${componentOptions}</select></div>
      <div class="field-row"><div class="field"><label>X</label><input id="instanceX" type="number" value="${Math.round(instance.position.x)}"></div><div class="field"><label>Y</label><input id="instanceY" type="number" value="${Math.round(instance.position.y)}"></div></div>
      <h3>Parameters / generics</h3><div id="parameterList">${parameters}</div>
      <h3>Source connection expressions</h3><div class="connection-list">${connections}</div>
      <div class="inspector-actions"><button id="enterInstance" class="primary">Enter component</button><button id="definitionCode">Definition</button><button id="instanceCode">Instantiation</button><button id="deleteInstance" class="danger">Delete</button></div>`;
    $('instanceName').addEventListener('change',event=>{instance.name=event.target.value.trim()||instance.name;commit('Renamed instance');render();});
    $('instanceModule').addEventListener('change',event=>{
      const target=findModule(event.target.value);if(!target)return;
      const oldConnections=instance.connections??{};instance.module=target.name;instance.library=target.library;instance.ports=target.ports.map(port=>({...clone(port),id:id('port')}));
      instance.connections=Object.fromEntries(instance.ports.filter(port=>oldConnections[port.name]!==undefined).map(port=>[port.name,oldConnections[port.name]]));
      commit('Changed instance component');render();
    });
    const updatePosition=()=>{instance.position.x=Number($('instanceX').value)||0;instance.position.y=Number($('instanceY').value)||0;commit('Moved instance');render();};
    $('instanceX').addEventListener('change',updatePosition);$('instanceY').addEventListener('change',updatePosition);
    ui.inspector.querySelectorAll('[data-parameter-value]').forEach(input=>input.addEventListener('change',event=>{instance.parameters={...(instance.parameters??{}),[event.target.dataset.parameterValue]:event.target.value};commit('Updated instance parameter');}));
    $('enterInstance').addEventListener('click',()=>enterInstance(instance));
    $('definitionCode').addEventListener('click',()=>openSource({moduleId:module.id,objectId:instance.id,kind:'instance'},true));
    $('instanceCode').addEventListener('click',()=>openSource({moduleId:module.id,objectId:instance.id,kind:'instance'},false));
    $('deleteInstance').addEventListener('click',()=>deleteInstance(module,instance));
  }

  function renderPortInspector(module,port) {
    ui.inspector.innerHTML=`<h2>Top-level port</h2>
      <div class="field"><label>Name</label><input id="portName" value="${esc(port.name)}"></div>
      <div class="field"><label>Direction</label><select id="portDirection"><option>input</option><option>output</option><option>inout</option></select></div>
      <div class="field"><label>Type</label><input id="portType" value="${esc(port.type)}"></div>
      <div class="field"><label>Width / range</label><input id="portWidth" value="${esc(port.width??'')}"></div>
      <div class="inspector-actions"><button id="portCode" class="primary">Open HDL</button><button id="deletePort" class="danger">Delete</button></div>`;
    $('portDirection').value=port.direction;
    $('portName').addEventListener('change',event=>{port.name=event.target.value.trim()||port.name;commit('Renamed port');render();});
    $('portDirection').addEventListener('change',event=>{port.direction=event.target.value;commit('Changed port direction');render();});
    $('portType').addEventListener('change',event=>{port.type=event.target.value.trim()||port.type;commit('Changed port type');render();});
    $('portWidth').addEventListener('change',event=>{port.width=event.target.value.trim()||undefined;commit('Changed port width');render();});
    $('portCode').addEventListener('click',()=>openSource({moduleId:module.id,objectId:port.id,kind:'port'}));
    $('deletePort').addEventListener('click',()=>{
      if(!confirm(`Delete port ${port.name} and connected nets?`))return;
      module.ports=module.ports.filter(item=>item.id!==port.id);module.nets=module.nets.filter(net=>net.from.portId!==port.id&&!net.to.some(endpoint=>!endpoint.instanceId&&endpoint.portId===port.id));
      select({moduleId:module.id,kind:'module'});commit('Deleted port');render();
    });
  }

  function renderNetInspector(module,net) {
    ui.inspector.innerHTML=`<h2>Net</h2>
      <div class="field"><label>Name</label><input id="netName" value="${esc(net.name)}"></div>
      <div class="field"><label>Type</label><input id="netType" value="${esc(net.type??'logic')}"></div>
      <div class="field"><label>Width / range</label><input id="netWidth" value="${esc(net.width??'')}"></div>
      <h3>Endpoints</h3><div class="connection-list"><div><span>Source</span><span>${esc(endpointLabel(module,net.from))}</span></div>${net.to.map(target=>`<div><span>Target</span><span>${esc(endpointLabel(module,target))}</span></div>`).join('')}</div>
      <div class="inspector-actions"><button id="netCode">Open source</button><button id="deleteNet" class="danger">Delete</button></div>`;
    $('netName').addEventListener('change',event=>{net.name=event.target.value.trim()||net.name;commit('Renamed net');render();});
    $('netType').addEventListener('change',event=>{net.type=event.target.value.trim()||undefined;commit('Changed net type');render();});
    $('netWidth').addEventListener('change',event=>{net.width=event.target.value.trim()||undefined;commit('Changed net width');render();});
    $('netCode').addEventListener('click',()=>openSource({moduleId:module.id,objectId:net.id,kind:'net'}));
    $('deleteNet').addEventListener('click',()=>{module.nets=module.nets.filter(item=>item.id!==net.id);select({moduleId:module.id,kind:'module'});commit('Deleted net');render();});
  }

  function select(selection) { state.selection=selection;renderInspector(currentModule());renderSelectionHighlight();postSelection(); }
  function renderSelectionHighlight() {
    ui.nodes.querySelectorAll('.selected').forEach(node=>node.classList.remove('selected'));
    ui.wires.querySelectorAll('.selected').forEach(node=>node.classList.remove('selected'));
    if(!state.selection?.objectId)return;
    if(state.selection.kind==='instance'||state.selection.kind==='port') ui.nodes.querySelector(`[data-kind="${state.selection.kind}"][data-object-id="${cssEscape(state.selection.objectId)}"]`)?.classList.add('selected');
    if(state.selection.kind==='net') renderWires(currentModule());
  }
  function renderSelectionStatus() {
    const module=currentModule();if(!module){ui.selection.textContent='';return;}
    if(!state.selection?.objectId){ui.selection.textContent=`${module.name}`;return;}
    const object=state.selection.kind==='instance'?module.instances.find(item=>item.id===state.selection.objectId):state.selection.kind==='port'?module.ports.find(item=>item.id===state.selection.objectId):state.selection.kind==='net'?module.nets.find(item=>item.id===state.selection.objectId):undefined;
    ui.selection.textContent=object?`${module.name} | ${state.selection.kind} | ${object.name}`:module.name;
  }

  function addComponent(moduleId) {
    const owner=currentModule(),component=findModule(moduleId||ui.componentSelect.value);if(!owner||!component){notify('Select a component to instantiate.','warning');return;}
    const base=`u_${component.name.replace(/[^A-Za-z0-9_]/g,'_')}`;const names=new Set(owner.instances.map(item=>item.name));let name=base,index=1;while(names.has(name))name=`${base}_${index++}`;
    const center=screenToWorld(ui.canvas.clientWidth*.52,ui.canvas.clientHeight*.45);
    const instance={id:id('instance'),name,module:component.name,library:component.library,position:{x:Math.max(220,center.x-100),y:Math.max(40,center.y-60)},ports:component.ports.map(port=>({...clone(port),id:id('port')})),parameters:{},connections:{}};
    owner.instances.push(instance);state.selection={moduleId:owner.id,objectId:instance.id,kind:'instance'};commit(`Added ${component.name}`);render();postSelection();
  }
  function addPort(direction) {
    const module=currentModule();if(!module)return;
    const suggested=direction==='input'?'input_signal':'output_signal';const name=prompt(`New ${direction} port name`,suggested)?.trim();if(!name)return;
    if(module.ports.some(port=>port.name===name)){notify(`Port ${name} already exists.`,'warning');return;}
    const port={id:id('port'),name,direction,type:module.language==='vhdl'?'std_logic':'logic',side:direction==='output'?'right':'left'};
    module.ports.push(port);state.selection={moduleId:module.id,objectId:port.id,kind:'port'};commit(`Added ${direction} port`);render();postSelection();
  }
  function deleteInstance(module,instance) {
    if(!confirm(`Delete instance ${instance.name} and all connected nets?`))return;
    module.instances=module.instances.filter(item=>item.id!==instance.id);module.nets=module.nets.filter(net=>net.from.instanceId!==instance.id&&!net.to.some(endpoint=>endpoint.instanceId===instance.id));
    state.selection={moduleId:module.id,kind:'module'};commit('Deleted instance');render();postSelection();
  }

  function enterInstance(instance) {
    const child=findModule(instance.module);if(!child){notify(`Component ${instance.module} is unresolved or external.`,'warning');return;}
    state.navigation.push({moduleId:child.id,label:`${instance.name}:${child.name}`});state.moduleId=child.id;state.selection={moduleId:child.id,kind:'module'};state.connectSource=undefined;render();requestAnimationFrame(fitDiagram);postSelection();
  }
  function navigateToIndex(index) {
    if(index<0||index>=state.navigation.length)return;
    state.navigation=state.navigation.slice(0,index+1);state.moduleId=state.navigation[index].moduleId;state.selection={moduleId:state.moduleId,kind:'module'};state.connectSource=undefined;render();requestAnimationFrame(fitDiagram);postSelection();
  }
  function openModule(moduleId) {
    const module=findModule(moduleId);if(!module)return;
    state.moduleId=module.id;state.navigation=[{moduleId:module.id,label:module.name}];state.selection={moduleId:module.id,kind:'module'};state.connectSource=undefined;render();requestAnimationFrame(fitDiagram);postSelection();
  }

  function autoLayout() {
    const module=currentModule();if(!module)return;
    const instances=module.instances;const byId=new Map(instances.map(item=>[item.id,item]));const incoming=new Map(instances.map(item=>[item.id,0]));const outgoing=new Map(instances.map(item=>[item.id,new Set()]));
    for(const net of module.nets) {
      if(!net.from.instanceId)continue;
      for(const target of net.to) if(target.instanceId&&target.instanceId!==net.from.instanceId&&byId.has(target.instanceId)) {
        if(!outgoing.get(net.from.instanceId).has(target.instanceId)){outgoing.get(net.from.instanceId).add(target.instanceId);incoming.set(target.instanceId,(incoming.get(target.instanceId)||0)+1);}
      }
    }
    const queue=instances.filter(item=>(incoming.get(item.id)||0)===0).map(item=>item.id);const level=new Map(queue.map(id=>[id,0]));
    while(queue.length){const current=queue.shift();for(const target of outgoing.get(current)||[]){level.set(target,Math.max(level.get(target)||0,(level.get(current)||0)+1));incoming.set(target,(incoming.get(target)||1)-1);if(incoming.get(target)===0)queue.push(target);}}
    let fallback=Math.max(0,...level.values());for(const instance of instances)if(!level.has(instance.id))level.set(instance.id,fallback++);
    const groups=new Map();for(const instance of instances){const value=level.get(instance.id)||0;if(!groups.has(value))groups.set(value,[]);groups.get(value).push(instance);}
    for(const [column,items] of [...groups.entries()].sort((a,b)=>a[0]-b[0])) {
      let y=86;
      for(const instance of items.sort((a,b)=>a.name.localeCompare(b.name))) {
        instance.position={x:390+column*330,y};
        y+=estimatedNodeHeight(instance)+44;
      }
    }
    commit('Auto-laid out current module');render();requestAnimationFrame(fitDiagram);
  }

  function estimatedNodeHeight(instance) {
    const ports=instance.ports??[];
    const left=ports.filter(port=>port.direction!=='output').length;
    const right=ports.filter(port=>port.direction==='output').length;
    return 48+Math.max(left,right,1)*26;
  }

  function startNodeDrag(event,node,instance,module) {
    if(event.button!==0)return;event.preventDefault();event.stopPropagation();select({moduleId:module.id,objectId:instance.id,kind:'instance'});
    const world=clientToWorld(event.clientX,event.clientY);state.dragging={pointerId:event.pointerId,node,instance,offsetX:world.x-instance.position.x,offsetY:world.y-instance.position.y,moved:false};node.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event) {
    if(state.dragging&&event.pointerId===state.dragging.pointerId){const world=clientToWorld(event.clientX,event.clientY);const x=Math.max(0,Math.min(SURFACE_WIDTH-220,world.x-state.dragging.offsetX));const y=Math.max(0,Math.min(SURFACE_HEIGHT-120,world.y-state.dragging.offsetY));state.dragging.instance.position={x,y};state.dragging.node.style.left=`${x}px`;state.dragging.node.style.top=`${y}px`;state.dragging.moved=true;renderWires(currentModule());return;}
    if(state.panning&&event.pointerId===state.panning.pointerId){state.pan.x=state.panning.panX+(event.clientX-state.panning.startX);state.pan.y=state.panning.panY+(event.clientY-state.panning.startY);applyTransform();}
  }
  function onPointerUp(event) {
    if(state.dragging&&event.pointerId===state.dragging.pointerId){const moved=state.dragging.moved;state.dragging=undefined;if(moved)commit('Moved instance');}
    if(state.panning&&event.pointerId===state.panning.pointerId){state.panning=undefined;ui.canvas.classList.remove('panning');}
  }
  function startPan(event) {
    const background=event.target===ui.canvas||event.target===ui.surface||event.target===ui.nodes||event.target===ui.wires;
    if(!background||!(event.button===1||(event.button===0&&state.spaceHeld)))return;
    event.preventDefault();state.panning={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,panX:state.pan.x,panY:state.pan.y};ui.canvas.setPointerCapture(event.pointerId);ui.canvas.classList.add('panning');
  }
  function applyTransform() { ui.surface.style.transform=`translate(${state.pan.x}px,${state.pan.y}px) scale(${state.zoom})`;ui.zoom.textContent=`${Math.round(state.zoom*100)}%`; }
  function clientToWorld(clientX,clientY) { const rect=ui.canvas.getBoundingClientRect();return {x:(clientX-rect.left-state.pan.x)/state.zoom,y:(clientY-rect.top-state.pan.y)/state.zoom}; }
  function screenToWorld(x,y) { return {x:(x-state.pan.x)/state.zoom,y:(y-state.pan.y)/state.zoom}; }
  function zoomAt(clientX,clientY,delta) {
    const rect=ui.canvas.getBoundingClientRect();const sx=clientX-rect.left,sy=clientY-rect.top;const before=screenToWorld(sx,sy);const factor=delta<0?1.12:0.89;state.zoom=Math.max(.25,Math.min(2,state.zoom*factor));state.pan.x=sx-before.x*state.zoom;state.pan.y=sy-before.y*state.zoom;applyTransform();
  }
  function fitDiagram() {
    const elements=[...ui.nodes.querySelectorAll('.node,.top-port-node')];if(!elements.length){state.zoom=1;state.pan={x:20,y:20};applyTransform();return;}
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const element of elements){minX=Math.min(minX,element.offsetLeft);minY=Math.min(minY,element.offsetTop);maxX=Math.max(maxX,element.offsetLeft+element.offsetWidth);maxY=Math.max(maxY,element.offsetTop+element.offsetHeight);}
    const padding=70,width=Math.max(1,maxX-minX),height=Math.max(1,maxY-minY);state.zoom=Math.max(.25,Math.min(1.15,(ui.canvas.clientWidth-padding*2)/width,(ui.canvas.clientHeight-padding*2)/height));state.pan.x=(ui.canvas.clientWidth-width*state.zoom)/2-minX*state.zoom;state.pan.y=(ui.canvas.clientHeight-height*state.zoom)/2-minY*state.zoom;applyTransform();
  }

  function openSource(selection=state.selection,preferDefinition=false) { vscode.postMessage({type:'openSource',selection:selection??{moduleId:state.moduleId,kind:'module'},preferDefinition}); }
  function focusSelection(selection) {
    if(!selection?.moduleId||!findModule(selection.moduleId))return;
    state.moduleId=selection.moduleId;const module=findModule(selection.moduleId);state.navigation=[{moduleId:module.id,label:module.name}];state.selection=selection;state.connectSource=undefined;render();requestAnimationFrame(()=>{fitDiagram();renderSelectionHighlight();});postSelection();
  }

  $('upButton').addEventListener('click',()=>navigateToIndex(state.navigation.length-2));
  ui.moduleSelect.addEventListener('change',event=>openModule(event.target.value));
  ui.componentSelect.addEventListener('change',()=>{$('addComponentButton').disabled=!ui.componentSelect.value;});
  $('addComponentButton').addEventListener('click',()=>addComponent(ui.componentSelect.value));
  $('addInputButton').addEventListener('click',()=>addPort('input'));
  $('addOutputButton').addEventListener('click',()=>addPort('output'));
  ui.connect.addEventListener('click',()=>{state.connectSource?cancelConnection():setStatus('Select a source port, then a destination port.');});
  $('autoLayoutButton').addEventListener('click',autoLayout);
  $('fitButton').addEventListener('click',fitDiagram);
  $('hierarchyButton').addEventListener('click',()=>vscode.postMessage({type:'showHierarchy'}));
  $('codeButton').addEventListener('click',()=>openSource());
  $('saveButton').addEventListener('click',()=>vscode.postMessage({type:'save'}));
  ui.canvas.addEventListener('pointerdown',event=>{startPan(event);if(event.target===ui.canvas||event.target===ui.surface||event.target===ui.nodes){state.selection={moduleId:state.moduleId,kind:'module'};renderInspector(currentModule());renderSelectionHighlight();postSelection();}});
  ui.canvas.addEventListener('wheel',event=>{event.preventDefault();zoomAt(event.clientX,event.clientY,event.deltaY);},{passive:false});
  window.addEventListener('pointermove',onPointerMove);window.addEventListener('pointerup',onPointerUp);window.addEventListener('pointercancel',onPointerUp);
  window.addEventListener('keydown',event=>{
    if(event.key===' '&&!isEditing(event.target)){state.spaceHeld=true;event.preventDefault();}
    if(event.key==='Escape')cancelConnection();
    if((event.key==='Delete'||event.key==='Backspace')&&!isEditing(event.target)){const instance=selectedInstance();if(instance)deleteInstance(currentModule(),instance);}
    if(event.key.toLowerCase()==='f'&&!event.ctrlKey&&!event.metaKey&&!isEditing(event.target)){event.preventDefault();fitDiagram();}
    if(event.key.toLowerCase()==='a'&&!event.ctrlKey&&!event.metaKey&&!isEditing(event.target)){event.preventDefault();autoLayout();}
    if(event.key.toLowerCase()==='c'&&!event.ctrlKey&&!event.metaKey&&!isEditing(event.target)){event.preventDefault();state.connectSource?cancelConnection():setStatus('Select a source port, then a destination port.');}
    if(event.altKey&&event.key==='ArrowUp'){event.preventDefault();navigateToIndex(state.navigation.length-2);}
    if((event.ctrlKey||event.metaKey)&&event.altKey&&event.key.toLowerCase()==='c'){event.preventDefault();openSource();}
    if((event.ctrlKey||event.metaKey)&&event.altKey&&event.key.toLowerCase()==='h'){event.preventDefault();vscode.postMessage({type:'showHierarchy'});}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();vscode.postMessage({type:'save'});}
  });
  window.addEventListener('keyup',event=>{if(event.key===' ')state.spaceHeld=false;});
  window.addEventListener('resize',()=>requestAnimationFrame(()=>renderWires(currentModule())));
  function isEditing(target){return target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement||target instanceof HTMLSelectElement;}

  window.addEventListener('message',event=>{
    const message=event.data;
    if(message.type==='projectState')initializeProject(message.project,message.selection,message.initial);
    else if(message.type==='focusSelection')focusSelection(message.selection);
    else if(message.type==='addComponent')addComponent(message.moduleId);
    else if(message.type==='autoLayout')autoLayout();
    else if(message.type==='fit')fitDiagram();
    else if(message.type==='documentError'||message.type==='operationError')setStatus(message.message,true);
  });

  vscode.postMessage({type:'ready'});
})();
