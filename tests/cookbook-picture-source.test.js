'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {useFullPublisherPhoto}=require('../lib/routes/recipe-book');
test('replace only the existing 150px Dirty Rice thumbnail with the full same-publisher image',()=>{
 const prefix='https://goodforrecipes.com/wp-content/uploads/2025/12/shrimp-sausage-dirty-rice-2025-12-02-082130';
 const source={url:'https://goodforrecipes.com/shrimp-sausage-dirty-rice/',photo:prefix+'-150x150-1.webp',ingredients:['fixture'],steps:['fixture']};
 assert.deepEqual(useFullPublisherPhoto(source),{...source,photo:prefix+'.webp'});
 for(const row of [{...source,kind:'saved-pin'},{...source,photo:prefix+'-720x900.webp'},{...source,url:'https://example.com/shrimp-sausage-dirty-rice/'}]){
  assert.equal(useFullPublisherPhoto(row),row);
 }
 assert.notEqual(source.photo,prefix+'.webp');
});
