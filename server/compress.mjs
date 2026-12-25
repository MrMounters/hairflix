import {gzipSync} from 'node:zlib';
// Vercel refuses function responses over 4.5 MB, and JSON shrinks to a small fraction of its size.
export function compress(response,acceptEncoding){
 const {headers={},body}=response;
 if(!body||Buffer.byteLength(body)<2048||!/\bgzip\b/.test(String(acceptEncoding||''))||headers['Content-Encoding']||!/json|text/.test(headers['Content-Type']||''))return response;
 return {...response,headers:{...headers,'Content-Encoding':'gzip',Vary:[headers.Vary,'Accept-Encoding'].filter(Boolean).join(', ')},body:gzipSync(body)};
}
