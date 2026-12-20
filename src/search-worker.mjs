import {search} from './search.mjs';

// One snapshot per open dialog. Closing it releases the text and line cache.
let notebooks;
const lineCache=new Map();
self.onmessage=({data})=>{
 if(data.notebooks){notebooks=data.notebooks;return;}
 const {id,query}=data;
 self.postMessage({id,results:search(notebooks,query,{lineCache})});
};
