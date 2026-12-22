import {timingSafeEqual,createHash} from 'node:crypto'
export const config={maxDuration:120}
const digest=x=>createHash('sha256').update(x).digest()
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 const fail=(status,error)=>res.status(status).json({error})
 if(req.method!=='POST')return fail(405,'Gunakan POST.')
 const {JBKU_IMAGE_URL:url,JBKU_IMAGE_MODEL:model,JBKU_IMAGE_KEY:key,JBKU_STUDIO_CODE:code}=process.env
 if(!url||!model||!key||!code||code.length<20||!url.startsWith('https://'))return fail(503,'Admin belum mengatur konektor gambar. Template lokal tetap tersedia.')
 if(!timingSafeEqual(digest(String(req.headers['x-jbku-code']||'')),digest(code)))return fail(403,'Kode akses Studio tidak sesuai.')
 const {prompt,kind}=req.body||{}
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>600||!['logo','bg'].includes(kind))return fail(400,'Periksa deskripsi gambar.')
 try{
 const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(108000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
 body:JSON.stringify({model,n:1,size:'1024x1024',prompt:(kind==='logo'?'Original esports mascot cutout, waist up, bold precise ink and vibrant cel shading. Center on transparent or solid black background. ':'Full bleed dramatic graphic esports editorial background, rich tonal depth, quiet center for overlay. ')+prompt.trim()+'. No lettering or watermark.'})})
 if(!r.ok)return fail(502,'Penyedia gambar menolak permintaan. Cek model, kuota dan konfigurasi.')
 const {data}=await r.json(),img=data?.[0]?.b64_json
 if(typeof img!=='string'||img.length>4000000||!/^(iVBORw0KGgo|\/9j\/|UklGR)/.test(img))return fail(502,'Format gambar harus PNG, JPEG, atau WebP base64 maksimal 3 MB.')
 res.status(200).json({image:img})
 }catch{return fail(502,'Koneksi penyedia gambar terputus. Coba kembali.')}
}
