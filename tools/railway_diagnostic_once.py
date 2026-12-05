"""Real headed Chromium + actual noVNC client, using only a local fixture."""
import asyncio,os,sys,tempfile,zipfile,threading,time,socket,urllib.request,json
from pathlib import Path
from playwright.async_api import async_playwright
import uvicorn
from fastapi import FastAPI
private=Path('private-data').resolve()
sys.path.insert(0,str(private/'runner'))
import interactive_workspace as iw
with tempfile.TemporaryDirectory() as temp:
 root=Path(temp)
 with zipfile.ZipFile(private/'runner'/'engine-source.zip') as z:z.extract('tools/intervention_relay.py',root)
 sys.path.insert(0,str(root))
 os.environ['RUNNER_API_KEY']='fixture-'+('a'*32)
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 origin=f'http://127.0.0.1:{port}'
 # Use the HTTP loopback fixture only; deployment uses fixed Railway HTTPS/WSS.
 iw.ORIGIN=origin;iw.PAGE=iw.PAGE.replace("'wss://'+location.host","'ws://'+location.host")
 original_headers=iw.headers
 def headers():
  h=original_headers();h['Content-Security-Policy']=h['Content-Security-Policy'].replace('wss://autonomous-career-agent-private-data-production.up.railway.app','ws://127.0.0.1:'+str(port));return h
 iw.headers=headers
 app=FastAPI()
 lane=asyncio.Lock();w=iw.register(app,lane)
 server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=port,log_level='warning',access_log=False))
 thread=threading.Thread(target=server.run,daemon=True);thread.start()
 deadline=time.monotonic()+10
 while not server.started:
  if time.monotonic()>deadline:raise RuntimeError('fixture server startup')
  time.sleep(.1)
 def ticket():
  req=urllib.request.Request(origin+'/workspace/ticket',method='POST',data=b'{"portal":"blank"}',headers={'Authorization':'Bearer '+os.environ['RUNNER_API_KEY'],'Content-Type':'application/json'})
  return json.loads(urllib.request.urlopen(req,timeout=5).read())['url']
 async def test():
  async with async_playwright() as p:
   browser=await p.chromium.launch(headless=True,args=['--no-sandbox'])
   context=await browser.new_context()
   assert (await context.request.get(origin+'/workspace/state')).status==401
   assert (await context.request.get(origin+'/workspace/assets/core/rfb.js')).status==401
   url=ticket();page=await context.new_page()
   await page.goto(url)
   await page.wait_for_function("document.getElementById('status').textContent.startsWith('Connected')",timeout=45000)
   await page.locator('#screen canvas').wait_for()
   assert await page.locator('#screen canvas').count()==1
   assert lane.locked()
   # Real noVNC keyboard/mouse input to headed Chromium; no employer website involved.
   canvas=page.locator('#screen canvas');await canvas.click(position={'x':250,'y':150})
   await page.keyboard.press('Control+l')
   await page.keyboard.type('about:blank')
   await page.keyboard.press('Enter')
   await page.locator('#close').click()
   await page.wait_for_function("document.getElementById('status').textContent==='Browser closed'",timeout=15000)
   assert not lane.locked()
   assert (await context.request.get(origin+'/workspace/state')).status==401
   await browser.close()
   print('INTERACTIVE_WORKSPACE_FIXTURE',json.dumps({'real_headed_chromium':True,'real_novnc_connection':True,'remote_canvas':True,'keyboard_mouse_sent':True,'unauthenticated_assets_denied':True,'lane_released':True,'employer_network_used':False,'applications_submitted':0}))
 try:asyncio.run(test())
 finally:
  if w.active:asyncio.run(w.close(w.active['token']))
  server.should_exit=True;thread.join(timeout=10)
