import {createSearch} from './search.mjs';

let search;
self.onmessage=({data})=>{
 if(data.notebooks){search=createSearch(data.notebooks);return;}
 const {id,query}=data;
 self.postMessage({id,results:search(query)});
};
