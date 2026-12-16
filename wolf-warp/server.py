import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from fit import correct

PORT=5185
ORIGINS={f'http://{host}:{port}' for host in ('localhost','127.0.0.1') for port in range(5173,5185)}
class Handler(BaseHTTPRequestHandler):
    def origin_ok(self): return self.headers.get('Origin') in ORIGINS
    def reply(self,status,data):
        payload=json.dumps(data,allow_nan=False).encode('utf-8')
        self.send_response(status)
        if self.origin_ok(): self.send_header('Access-Control-Allow-Origin',self.headers['Origin'])
        self.send_header('Vary','Origin');self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
    def do_OPTIONS(self):
        if not self.origin_ok(): return self.reply(403,{'error':'Origin not allowed'})
        self.send_response(204);self.send_header('Access-Control-Allow-Origin',self.headers['Origin']);self.send_header('Access-Control-Allow-Methods','POST, GET, OPTIONS');self.send_header('Access-Control-Allow-Headers','Content-Type');self.send_header('Vary','Origin');self.end_headers()
    def do_GET(self):
        if self.path=='/health': self.reply(200,{'engine':'Chameleon Warp collision','version':5,'weights':True,'poseFit':True,'release':'1.1a'})
        else: self.reply(404,{'error':'Not found'})
    def do_POST(self):
        if not self.origin_ok(): return self.reply(403,{'error':'Origin not allowed'})
        if self.path not in ('/fit','/weights'): return self.reply(404,{'error':'Not found'})
        try:
            if self.headers.get_content_type()!='application/json': raise ValueError('Expected JSON')
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=24_000_000: raise ValueError('Invalid request size')
            raw=json.loads(self.rfile.read(size))
            if self.path=='/weights':
                from skin_transfer import calculate
                result=calculate(raw);print('Weights:',result['report'],flush=True);return self.reply(200,result)
            out,report,hidden=correct(raw['body'],raw['faces'],raw['garment'],raw['garmentFaces'],prefit=raw.get('prefit') is True,mode=raw.get('mode','refit'),mask=raw.get('mask') is True,group=raw.get('group','Chest'),layer=raw.get('layer'),item_id=raw.get('itemId'))
            print('Fit:',report,flush=True)
            self.reply(200,{'positions':out.ravel().tolist(),'report':report,'hiddenFaces':hidden})
        except Exception as exc:
            self.reply(400,{'error':str(exc)})
if __name__=='__main__':
    print(f'Wolf Warp 1.1a (Quality Gate): http://127.0.0.1:{PORT}',flush=True)
    HTTPServer(('127.0.0.1',PORT),Handler).serve_forever()
