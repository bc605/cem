from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import html, json, math, zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'outputs' / 'employee-portal-batch-01'
OUT.mkdir(parents=True, exist_ok=True)
(OUT / 'screens').mkdir(exist_ok=True)
FONT = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'
C = dict(ink='#16161D', bg='#F4F4F7', white='#FFFFFF', border='#E5E5EC', muted='#666675', primary='#5752DA', tint='#EEEDFF', green='#16734A', greenbg='#EAF7EF', orange='#985A10', orangebg='#FFF4DF', red='#B83545', redbg='#FFF0F2')
S=2
fonts={}
def font(size,bold=False):
    key=(size,bold)
    if key not in fonts:
        f=ImageFont.truetype(FONT,int(size*S))
        try: f.set_variation_by_axes([700 if bold else 400])
        except Exception: pass
        fonts[key]=f
    return fonts[key]
def width(s,size=16,bold=False): return font(size,bold).getlength(s)/S
def wrap(s,size,w,bold=False):
    out=[]
    for line in s.split('\n'):
        current=''
        for c in line:
            if width(current+c,size,bold)>w and current:
                out.append(current);current=c
            else:current+=c
        out.append(current)
    return out

class Canvas:
    def __init__(self,w=390,h=900):
        self.w=w;self.h=h;self.im=Image.new('RGB',(w*S,h*S),C['bg']);self.d=ImageDraw.Draw(self.im);self.parts=[];self.hot=[];self.text_bounds=[]
        self.rect(0,0,w,h,C['bg'],0)
    def rect(self,x,y,w,h,fill,r=0,stroke=None):
        self.d.rounded_rectangle((x*S,y*S,(x+w)*S,(y+h)*S),radius=r*S,fill=fill,outline=stroke,width=S)
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"'+(f' stroke="{stroke}"' if stroke else '')+'/>')
    def line(self,pts,color,sw=1.8):
        self.d.line([(x*S,y*S) for x,y in pts],fill=color,width=round(sw*S),joint='curve')
        self.parts.append('<polyline points="'+' '.join(f'{x},{y}' for x,y in pts)+f'" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"/>')
    def circle(self,x,y,r,fill,stroke=None,sw=1.8):
        self.d.ellipse(((x-r)*S,(y-r)*S,(x+r)*S,(y+r)*S),fill=fill,outline=stroke,width=round(sw*S))
        self.parts.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill or "none"}"'+(f' stroke="{stroke}" stroke-width="{sw}"' if stroke else '')+'/>')
    def text(self,x,y,s,size=16,color=None,bold=False,w=None,line=None):
        color=color or C['ink'];line=line or round(size*1.55)
        lines=wrap(s,size,w,bold) if w else s.split('\n')
        for i,t in enumerate(lines):
            yy=y+i*line
            # Matching top-aligned text in SVG and PNG, with Noto Sans TC used in both.
            self.d.text((x*S,yy*S),t,font=font(size,bold),fill=color,anchor='lt')
            self.parts.append(f'<text x="{x}" y="{yy}" font-family="Noto Sans TC" font-size="{size}" font-weight="{700 if bold else 400}" fill="{color}" dominant-baseline="text-before-edge">{html.escape(t)}</text>')
            self.text_bounds.append((x,yy,x+width(t,size,bold),yy+line,t))
        return len(lines)*line
    def icon(self,name,x,y,color=None,size=22):
        col=color or C['ink'];k=size/24
        def p(a):return [(x+xx*k,y+yy*k) for xx,yy in a]
        def l(a):self.line(p(a),col,1.8)
        if name=='clock': self.circle(x+12*k,y+12*k,9*k,None,col);l([(12,6),(12,12),(16,14)])
        elif name=='check': l([(5,12),(10,17),(20,6)])
        elif name=='arrow': l([(5,12),(19,12)]);l([(14,7),(19,12),(14,17)])
        elif name=='back':l([(15,5),(8,12),(15,19)])
        elif name=='home':l([(3,11),(12,3),(21,11)]);l([(5,10),(5,21),(10,21),(10,15),(14,15),(14,21),(19,21),(19,10)])
        elif name=='calendar':self.rect(x+4*k,y+5*k,16*k,16*k,'none' if False else C['white'],3, col);l([(4,10),(20,10)]);l([(8,2),(8,7)]);l([(16,2),(16,7)])
        elif name=='file':l([(6,3),(15,3),(19,7),(19,21),(5,21),(5,3),(6,3)]);l([(9,11),(15,11)]);l([(9,15),(15,15)])
        elif name=='bell':l([(5,17),(7,14),(7,9),(9,5),(15,5),(17,9),(17,14),(19,17),(5,17)]);l([(10,21),(14,21)])
        elif name=='user':self.circle(x+12*k,y+7*k,4*k,None,col);l([(4,21),(5,17),(9,14),(15,14),(19,17),(20,21)])
        elif name=='pin':self.circle(x+12*k,y+9*k,5*k,None,col);l([(7,10),(8,14),(12,21),(16,14),(17,10)])
        elif name=='wifi':l([(3,8),(7,5),(12,4),(17,5),(21,8)]);l([(6,12),(9,10),(15,10),(18,12)]);l([(9,16),(12,14),(15,16)]);self.circle(x+12*k,y+20*k,1*k,col)
        elif name=='lock':self.rect(x+5*k,y+10*k,14*k,11*k,C['white'],3,col);l([(8,10),(8,6),(10,3),(14,3),(16,6),(16,10)])
        elif name=='alert':self.circle(x+12*k,y+12*k,9*k,None,col);l([(12,6),(12,13)]);self.circle(x+12*k,y+17*k,0.8*k,col)
        elif name=='refresh':l([(20,8),(17,4),(10,3),(5,7),(3,12),(5,18),(10,21),(17,20),(20,16)]);l([(20,3),(20,8),(15,8)])
    def pill(self,x,y,s,tone='tint'):
        pairs={'tint':('tint','primary'),'green':('greenbg','green'),'orange':('orangebg','orange'),'red':('redbg','red'),'gray':('bg','muted')}
        bg,fg=pairs[tone];ww=width(s,12,True)+20;self.rect(x,y,ww,26,C[bg],13);self.text(x+10,y+3,s,12,C[fg],True);return ww
    def card(self,x,y,w,h,bg='white'):
        self.rect(x,y+3,w,h,'#EDEDF1',24);self.rect(x,y,w,h,C.get(bg,bg),24)
    def button(self,y,label,target=None,secondary=False,disabled=False,x=24,w=342):
        bg='border' if disabled else ('tint' if secondary else 'primary');fg='muted' if disabled else ('primary' if secondary else 'white')
        self.rect(x,y,w,52,C[bg],14);self.text(x+(w-width(label,16,True))/2,y+13,label,16,C[fg],True)
        if target:self.hot.append(dict(x=x,y=y,w=w,h=52,label=label,target=target))
    def header(self,title,sub,time='18:03',back='H01'):
        self.rect(0,0,390,162,C['ink'],0)
        self.text(24,15,time,14,C['white'],True);self.line([(305,28),(305,24),(311,24),(311,20),(317,20),(317,16)],C['white'],2);self.rect(332,17,22,11,C['white'],3);self.rect(356,20,2,5,C['white'],1)
        if back:
            self.icon('back',20,62,C['white']);self.hot.append(dict(x=12,y=50,w=44,h=44,label='返回',target=back));xx=57
        else:xx=24
        self.text(xx,57,title,24,C['white'],True);self.text(24,105,sub,14,'#CECEDB',w=342)
    def nav(self):
        self.rect(0,820,390,80,C['white'],0)
        for i,(name,ic) in enumerate([('首頁','home'),('班表','calendar'),('申請','file'),('通知','bell'),('我的','user')]):
            x=15+i*76;col=C['primary'] if i==0 else C['muted']
            if i==0:self.rect(x+10,826,42,30,C['tint'],15)
            self.icon(ic,x+21,830,col,20);self.text(x+16,858,name,14,col,i==0)
        self.rect(138,889,114,4,C['ink'],2)
    def notice(self,y,title,body,tone='green',h=None):
        bg={'green':'greenbg','orange':'orangebg','red':'redbg','tint':'tint'}[tone];fg={'tint':'primary'}.get(tone,tone)
        ls=wrap(body,14,278);h=h or 64+len(ls)*22
        self.rect(24,y,342,h,C[bg],20);self.icon('check' if tone=='green' else 'alert',40,y+18,C[fg],20);self.text(68,y+16,title,16,C[fg],True,w=282);self.text(40,y+49,body,14,C[fg],w=310,line=22)
        return y+h
    def save(self,id,title):
        svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}" role="img"><title>{html.escape(title)}</title>'+''.join(self.parts)+'</svg>'
        (OUT/'screens'/f'{id}.svg').write_text(svg,encoding='utf-8');self.im.save(OUT/'screens'/f'{id}.png')
        bad=[b for b in self.text_bounds if b[0]<0 or b[2]>self.w+1 or b[3]>self.h]
        if bad:raise ValueError((id,'text overflow',bad))

screens=[]
def add(id,title,c,category,notes,decisions=None):
    c.save(id,title);screens.append(dict(id=id,title=title,category=category,notes=notes,decisions=decisions or [],hotspots=c.hot))

def home(id='H01',mode='physical',stage='working'):
    c=Canvas();remote=mode=='remote';name='品妤' if remote else '書妍';time='09:28' if remote else ('17:58' if stage=='working' else '18:03')
    c.header(f'{"早安" if remote else "辛苦了"}，{name}',f'9 月 7 日，星期一 · {"SEO 遠端固定班" if remote else "行政固定日班"}',time,None)
    c.circle(344,78,22,C['primary']);c.text(333,65,name[-1],20,C['white'],True)
    c.card(16,148,358,656)
    # Date ribbon
    for i,(day,date) in enumerate(zip(['一','二','三','四','五','六','日'],range(7,14))):
        xx=29+i*48
        if i==0:c.rect(xx,164,44,62,C['ink'],14)
        c.text(xx+15,170,day,12,C['white'] if i==0 else C['muted']);c.text(xx+12,191,str(date).zfill(2),16,C['white'] if i==0 else C['ink'],True)
    c.text(36,248,'今日出勤',16,bold=True);c.pill(245,244,'遠端辦公' if remote else '總公司','tint')
    c.text(36,280,time,44,bold=True);c.text(188,304,'準備開始' if remote else ('上班中' if stage=='working' else '已下班'),16,C['muted'])
    c.icon('clock',36,346,C['muted'],18);c.text(62,341,'09:30–18:30' if remote else '09:00–18:00',14,C['muted'])
    c.icon('wifi' if remote else 'pin',214,346,C['primary'],18);c.text(240,341,'遠端驗證' if remote else 'GPS 已通過',14,C['muted'])
    if stage=='pending':c.button(382,'繼續填寫日報','R01',x=36,w=318)
    elif stage=='done':c.button(382,'今日流程已完成',disabled=True,x=36,w=318)
    else:c.button(382,'上班打卡' if remote else '下班打卡','C02' if remote else 'C01',x=36,w=318)
    labels=[('上班','尚未打卡' if remote else '08:58'),('下班','18:03' if stage in ['pending','done'] else '尚未打卡'),('日報','已送出' if stage=='done' else ('待補交' if stage=='pending' else '下班後填'))]
    for i,(la,val) in enumerate(labels):
        xx=36+i*107;c.circle(xx+9,468,8,C['greenbg'] if (i==0 and not remote) or stage=='done' or (i==1 and stage=='pending') else C['bg']);c.text(xx+24,457,la,14,C['muted']);c.text(xx,487,val,14,C['orange'] if stage=='pending' and i==2 else C['ink'],True)
    c.line([(36,525),(354,525)],C['border'],1)
    for i,(la,ic) in enumerate([('請假','calendar'),('補打卡','clock')]):
        xx=36+i*165;c.rect(xx,541,153,63,C['bg'],16);c.icon(ic,xx+25,559,C['muted'],19);c.text(xx+58,558,la,14,C['muted'])
    c.text(36,617,'出勤制度：非排班制 · 依值班自動排定',12,C['muted'])
    c.text(36,649,'待辦與通知',16,bold=True)
    c.circle(44,690,4,C['orange'] if stage=='pending' else C['primary']);c.text(58,676,'日報尚未送出，請稍後補交' if stage=='pending' else '8 月薪資單已發布',14,w=284)
    c.text(36,723,'假期餘額',14,C['muted']);c.text(36,754,'特休  48 h',20,bold=True);c.text(219,754,'補休  6 h',20,bold=True)
    c.nav();return c

def detail(id,remote=False):
    c=Canvas();c.header('確認上班打卡' if remote else '確認下班打卡','確認值班與驗證結果後送出','09:31' if remote else '18:03','H02' if remote else 'H01')
    c.card(24,182,342,294);c.pill(44,204,'遠端辦公' if remote else '實體辦公');c.text(44,247,'09:31:08' if remote else '18:03:12',40,bold=True);c.text(44,302,'系統時間 · 不可編輯',14,C['muted'])
    for yy,l,r in [(351,'工作日期','2026 / 09 / 07'),(391,'當日值班','SEO 遠端固定班' if remote else '行政固定日班'),(431,'預定時間','09:30–18:30' if remote else '09:00–18:00')]:
        c.text(44,yy,l,14,C['muted']);c.text(156,yy,r,14,bold=True)
    c.notice(496,'遠端驗證通過' if remote else '總公司 · GPS 驗證通過','已符合此值班允許的遠端驗證條件。' if remote else '目前位置在有效範圍內，可進行打卡。')
    c.text(28,642,'送出後將保存原始打卡紀錄。','Body' if False else 14,C['muted'],w=334)
    c.button(690,'確認上班打卡' if remote else '確認下班打卡','C03' if remote else 'R01');c.button(756,'取消','H02' if remote else 'H01',True)
    c.text(95,852,'已保存的原始時間不可編輯',12,C['muted']);return c

def report(stage='editing'):
    c=Canvas();c.header('今日工作日報','2026 / 09 / 07 · 行政固定日班','18:03','H03')
    c.notice(180,'下班打卡已保存 · 18:03','填寫日報不會變更已保存的下班卡。',h=106)
    y=306
    if stage=='failed':
        c.notice(y,'日報尚未送出','網路連線中斷。已保留本頁內容，請重試。','red',110);y=436
    c.text(24,y,'今日完成事項 *',16,bold=True);y+=34
    c.rect(24,y,342,115 if stage!='failed' else 100,C['white'],16,C['red'] if stage=='required' else C['border'])
    body='請填寫今日完成的工作' if stage=='required' else '完成辦公用品盤點與採購申請，\n更新本月行政費用明細。'
    c.text(40,y+16,body,16,C['muted'] if stage=='required' else C['ink'],w=310)
    if stage=='required':c.text(24,y+122,'請先填寫今日完成事項',14,C['red']);y+=156
    else:
        c.text(278,y+80,'25 字',12,C['muted']);y+=132 if stage!='failed' else 112
    if stage!='failed':
        c.text(24,y,'進度／成果',16,bold=True);y+=32;c.rect(24,y,342,54,C['white'],14,C['border']);c.text(40,y+14,'盤點已完成，採購待主管確認',14,w=310);y+=76
        c.text(24,y,'問題與協助',16,bold=True);c.text(202,y,'明日計畫',16,bold=True);y+=32
        c.rect(24,y,164,58,C['white'],14,C['border']);c.text(40,y+16,'需要的協助…',14,C['muted'])
        c.rect(202,y,164,58,C['white'],14,C['border']);c.text(218,y+16,'明日工作安排…',14,C['muted'])
    else:c.text(24,y+8,'重新送出僅處理日報，無需再次打下班卡。',14,C['muted'],w=342)
    c.button(718,'重試送出日報' if stage=='failed' else '送出日報','R03' if stage=='failed' else ('R01' if stage=='required' else 'R02'))
    c.button(783,'返回首頁，稍後填寫' if stage=='failed' else '儲存草稿，稍後填寫','H03' if stage=='failed' else 'R05',True)
    c.text(82,858,'工作日期與值班依下班卡帶入',12,C['muted']);return c

def result(title,subtitle,big,body,button,target,back='H03',extra=None):
    c=Canvas();c.header(title,subtitle,back=back);c.card(24,190,342,400);c.circle(195,259,36,C['greenbg']);c.icon('check',177,241,C['green'],36);c.text(44,324,big,28,bold=True,w=302);c.text(44,381,body,16,C['muted'],w=302)
    if extra:c.pill(44,523,extra,'green')
    c.button(656,button,target);c.text(64,746,'原始打卡與日報分開保存',14,C['muted']);return c

def exception(title,subtitle,message,body,action,target,secondary='返回首頁',tone='red',reason=None):
    c=Canvas();c.header(title,subtitle);c.card(24,184,342,202);c.icon('pin',44,209,C['muted'],22);c.text(76,207,'總公司 · 行政固定日班',16,bold=True);c.text(44,255,'18:03',40,bold=True);c.text(44,322,'2026 / 09 / 07 · 下班打卡',14,C['muted'])
    c.notice(408,message,body,tone)
    if reason:
        c.text(24,588,'異常原因 *',16,bold=True);c.rect(24,622,342,56,C['white'],14,C['border']);c.text(40,637,reason,14,w=310)
    else:c.text(24,600,'請依提示完成驗證，或提出補打卡申請。',14,C['muted'],w=342)
    c.button(710,action,target,disabled=target is None);c.button(778,secondary,'H01',True);return c

add('H01','首頁 · 實體固定班',home(), '首頁', ['今日工作流程分為上班、下班、日報三個獨立節點。','已確認：非排班制員工不顯示選班功能。首頁只保留無互動的出勤制度文字說明。','本批請假、補卡與底部其他導覽為視覺範圍，尚未開放跳轉。'])
add('H02','首頁 · 遠端固定班',home('H02','remote'), '首頁',['遠端驗證方式由員工值班帶入，不讓員工任意切換以略過驗證。'],['示範時間調為 09:31，與 SEO 09:30–18:30 值班一致；遲到判定政策另行確認。'])
add('H03','首頁 · 下班完成／日報待補',home('H03',stage='pending'), '日報',['即使日報網路失敗，18:03 下班卡仍保持成功。','續填只開啟日報，不重送下班卡。'],['TBD-005：補交期限與逾期標記待確認。'])
add('H04','首頁 · 今日流程完成',home('H04',stage='done'), '日報',['日報送出後只更新日報節點，原始打卡不改變。'])
add('C01','確認下班 · GPS',detail('C01'), '打卡',['系統時間不可編輯；送出下班成功後才開啟日報。','GPS 只展示驗證摘要，不展示真實位置或員工識別資訊。'])
add('C02','確認上班 · 遠端',detail('C02',True), '打卡',['遠端條件已通過，未顯示完整 IP。','確認後保存原始上班卡。'])
add('C03','上班打卡成功',result('上班打卡成功','遠端辦公 · SEO 遠端固定班','09:31:08','工作日期 2026 / 09 / 07\n遠端驗證通過\n事件摘要 CLK-…0931','查看上班中首頁','H05',back='H02',extra='原始紀錄已保存'), '打卡',['原始時間唯讀。已通過驗證不代表可忽略值班遲到判定。'])
add('R01','日報 · 編輯中',report(), '日報',['下班卡已成功後才進入本頁；完成事項必填。','預覽送出按鈕示範首次網路失敗情境，再由重試前往成功。','預覽為展示用文字，不寫入任何資料。'],['TBD-005：其他欄位是否必填、附件、最大字數與補交期限待確認。'])
add('R02','日報 · 網路失敗',report('failed'), '日報',['保留已填內容；只重試日報。','可返回 H03 核對下班卡仍成功，再續填。'],['TBD-005：跨裝置草稿保存與期限需另確認；本稿不保證離線永久保存。'])
add('R03','日報 · 送出成功',result('日報已送出','2026 / 09 / 07 · 行政固定日班','今天的工作已記錄','下班卡 18:03 · 已保存\n工作日報 · 已送出\n你可以隨時查看今日狀態。','返回首頁','H04',extra='兩筆獨立紀錄'), '日報',['成功後首頁三節點各自完成。重複送出不可產生第二份日報。'])
add('R04','日報 · 必填驗證',report('required'), '日報',['完成事項為空時不可正式送出；下班卡不受影響。','此預覽按鈕導回已填範例以核對修正後狀態。'])
add('R05','日報 · 草稿已儲存',result('日報草稿已儲存','2026 / 09 / 07 · 行政固定日班','稍後可以繼續填寫','下班卡 18:03 · 已保存\n日報仍為草稿，尚未正式送出。','返回首頁','H03',extra='尚未正式送出'), '日報',['草稿與正式送出分開呈現；儲存成功才顯示本頁。'])
add('X01','定位權限未開啟',exception('開啟定位權限','尚未取得位置','需要位置才能驗證','定位僅用於確認是否位於允許的打卡範圍。','開啟定位，重新驗證','C01',tone='orange'), '例外',['按鈕示範授權後回到確認頁，不會真的請求裝置定位。','可改用值班已允許的其他方式；不允許的方法不得出現。'])
add('X02','定位逾時',exception('暫時無法定位','GPS 訊號不穩定','定位已逾時','未取得可靠位置，尚未送出打卡。請移至訊號較佳處後重試。','重新定位','C01',tone='orange'), '例外',['逾時與權限未開分開說明。補打卡入口屬下一批申請流程。'])
add('X03','錯誤地點 · 拒絕方案',exception('不在允許的打卡範圍','方案 A · 待產品決策','無法在此地點打卡','目前位置未通過總公司驗證。本次未建立打卡紀錄。','重新驗證','C01'), '例外',['具體拒絕原因與恢復動作。'],['TBD-003：拒絕或允許異常提交尚未定案；本頁為方案 A。'])
add('X04','錯誤地點 · 異常提交方案',exception('地點驗證未通過','方案 B · 待產品決策','可提出異常打卡','補充原因後送出，紀錄將標記異常並等待後續處理。','送出異常打卡','X10',tone='orange',reason='外出辦理公司交付事項'), '例外',['異常原因必填，成功不能呈現為正常驗證通過。'],['TBD-003：本頁為可選方案 B，處理者與審核路徑尚待確認。'])
add('X05','打卡 · 網路失敗／結果未知',exception('打卡結果尚待確認','連線中斷','尚未確認是否保存','送出後連線中斷。先查詢既有結果，避免重複建立打卡。','重新連線並查詢','X07',tone='orange'), '例外',['重新連線先查詢同一打卡事件；若已有紀錄直接展示既有成功結果。','不能把未知結果直接寫成未保存；未保存才允許安全重試。'])
add('X06','打卡 · 處理中',exception('正在送出下班卡','請稍候','正在確認打卡結果','處理中不接受重複點擊。取得成功結果後才會開啟日報。','處理中…',None,tone='tint'), '例外',['按鈕視覺禁用；本頁為靜態狀態，使用畫布選單切換成功或失敗。','正式互動需防止重複請求與導頁。'])
add('X07','打卡 · 已有相同紀錄',result('下班卡已存在','已取回既有結果','18:03:12','工作日期 2026 / 09 / 07\n總公司 · GPS 驗證通過\n本次未新增第二筆打卡。','繼續填寫日報','R01',extra='重複操作已合併'), '例外',['伺服器回傳已存在時展示既有原始紀錄。'])
add('X08','超出有效打卡時間',exception('超出有效打卡時間','有效時間由值班規則決定','本次無法直接打卡','目前時間不在此值班允許時段。可返回首頁申請補打卡。','返回首頁','H01',tone='orange'), '例外',['具體提示有效時間限制；不自行設定容許分鐘數。'],['有效時間外是否允許異常提交，尚待產品決策；本頁示範拒絕方案。'])
add('X09','跨日班 · 日期歸屬',result('確認跨日班紀錄','客服晚班 · 王建翔','00:02 · 翌日','值班 09/07 15:30–09/08 00:00\n工作日期 2026 / 09 / 07\n實際打卡 2026 / 09 / 08','返回畫布首頁','H01',extra='跨日示範'), '例外',['將工作日期與實際日曆日期分開顯示，避免誤認。'],['TBD-008：暫按上班日歸屬展示，尚未定案。','此頁是日期示範，不代表已正式驗證跨日政策。'])
add('X10','異常打卡 · 已受理',result('異常打卡已受理','方案 B · 待產品決策','18:03:12','原始打卡已保存並標記地點異常。\n出勤判定待後續處理。','返回異常方案','X04',back='X04',extra='原始卡已保存'), '例外',['異常打卡保留原始事件，不能改寫為正常驗證通過。'],['TBD-003：本頁為方案 B 的結果；後續審核與日報啟動政策需確認。'])

# Remote working home with an explicit successful clock-in time.
rw=home('H05','remote')
# Repaint the central card content only to represent the next state.
rw.rect(36,280,318,78,C['white']);rw.text(36,280,'09:31',44,bold=True);rw.text(188,304,'上班中',16,C['muted']);rw.button(382,'下班時間尚未到',disabled=True,x=36,w=318)
rw.rect(36,487,90,25,C['white']);rw.text(36,487,'09:31',14,bold=True);rw.hot=[h for h in rw.hot if h['y']!=382]
add('H05','首頁 · 遠端上班完成',rw,'首頁',['遠端上班卡已保存。','下班有效時間由值班決定，這裡僅展示按鈕尚未開放狀態。'],['正式有效時間政策待確認。'])

manifest=dict(version='v0.2-review',date='2026-09-06',figmaTarget='https://www.figma.com/design/MqojcT7acA7jVHmN2BH0Nt/Untitled',screens=screens)
(OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')

# Contact sheet, suitable for an immediate in-chat preview.
preview=Image.new('RGB',(1340,1110),'#ECECF1');p=ImageDraw.Draw(preview)
p.text((44,24),'員工前台  /  第一批視覺核對',font=ImageFont.truetype(FONT,30),fill=C['ink'])
p.text((44,70),'現代極簡卡片風 · 首頁 → 日報 → 失敗仍保留下班卡',font=ImageFont.truetype(FONT,18),fill=C['muted'])
for i,(id,label) in enumerate([('H01','01  首頁'),('R01','02  下班成功後填日報'),('R02','03  日報失敗')]):
    img=Image.open(OUT/'screens'/f'{id}.png').resize((390,900),Image.Resampling.LANCZOS);x=44+i*431
    p.text((x,123),label,font=ImageFont.truetype(FONT,18),fill=C['ink']);preview.paste(img,(x,166))
preview.save(OUT/'preview.png')

# Full vector canvas, with each screen grouped for later Figma import.
cols=5;cellw=450;cellh=1050;rows=math.ceil(len(screens)/cols);W=cols*cellw+64;H=rows*cellh+180
parts=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}"><rect width="100%" height="100%" fill="#E9E9EF"/><text x="40" y="65" font-family="Noto Sans TC" font-size="36" font-weight="700">員工前台 · 第一批原型規格核對</text><text x="40" y="110" font-family="Noto Sans TC" font-size="20" fill="#666675">首頁／打卡／日報 · 草案 v0.2 · 待產品決策請搭配 review.html 旁註</text>']
for i,s in enumerate(screens):
    x=40+(i%cols)*cellw;y=160+(i//cols)*cellh
    raw=(OUT/'screens'/f'{s["id"]}.svg').read_text(encoding='utf-8');body=raw[raw.index('</title>')+8:raw.rindex('</svg>')]
    parts.append(f'<g id="{s["id"]}" transform="translate({x},{y})"><text x="0" y="25" font-family="Noto Sans TC" font-size="18" font-weight="700">{html.escape(s["id"]+" · "+s["title"])}</text><g transform="translate(0,55)">{body}</g></g>')
parts.append('</svg>');(OUT/'employee-portal-board.svg').write_text(''.join(parts),encoding='utf-8')
print(json.dumps({'output':str(OUT),'screens':len(screens),'textBounds':'all within artboards'},ensure_ascii=False))

template=(ROOT/'work/design_review_template.html').read_text(encoding='utf-8')
(OUT/'review.html').write_text(template.replace('/*MANIFEST*/{}',json.dumps(manifest,ensure_ascii=False)),encoding='utf-8')
