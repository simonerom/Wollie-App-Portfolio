if (api.tool !== 'holdings') throw Error('Unsupported request');
return api.read('assets', {});
