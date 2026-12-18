if (api.tool !== 'holdings') throw Error('Unsupported request');
const {items,more} = await api.read('items',{});
if (!Array.isArray(items) || items.length > 30 || typeof more!=='boolean') throw Error('Invalid collection');
const positions = items.map(({symbol,quantity,eur,fetched_at}) => ({
  symbol,quantity,quotedAt:fetched_at,
  amount:typeof eur === 'number' && eur >= 0 && fetched_at ? quantity * eur : null
}));
const missing = positions.filter(x=>x.amount===null).length;
const subtotal = positions.reduce((sum,item)=>sum+(item.amount??0),0);
return {positions, subtotal, missing, more};
