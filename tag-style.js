export const PALETTE = Object.freeze([
  ['tagRose','#be526c'], ['tagAmber','#a86622'], ['tagOlive','#6f792a'], ['tagGreen','#32805b'],
  ['tagTeal','#247d81'], ['tagBlue','#4779b8'], ['tagViolet','#805caa'], ['tagSlate','#637589']
]);
export const TAG_ICONS = Object.freeze(['⭐','📌','📚','💡','✅','🎯']);
const HEX=/^#[0-9a-fA-F]{6}$/;
const PICTO='\\p{Extended_Pictographic}\\uFE0F?\\p{Emoji_Modifier}?';
const EMOJI=new RegExp(`^(?:${PICTO}(?:\\u200d${PICTO})*|\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20e3)$`,'u');
export const validTagColor = value => typeof value==='string' && HEX.test(value);
export const validTagIcon = value => typeof value==='string' && (value==='' || value.length<=32 && EMOJI.test(value));
const object=value=>value!==null && typeof value==='object' && Object.getPrototypeOf(value)===Object.prototype;
export const sameTagStyle = (a,b) => (a?.color||'')===(b?.color||'') && (a?.icon||'')===(b?.icon||'');
export function cleanTagStyle(value,code='tagStyleInvalid') {
  if (!object(value) || !Object.keys(value).every(key=>key==='color'||key==='icon') ||
      (Object.hasOwn(value,'color') && value.color!=='' && !validTagColor(value.color)) ||
      (Object.hasOwn(value,'icon') && !validTagIcon(value.icon))) throw new Error(code);
  return {...(value.color?{color:value.color.toLowerCase()}:{}),...(value.icon?{icon:value.icon}:{})};
}
export function readTagStyles(raw,tags,code) {
  if (!object(raw) || Object.keys(raw).length>Object.keys(tags).length) throw new Error(code);
  const result={};
  for (const [id,value] of Object.entries(raw)) {
    if (!Object.hasOwn(tags,id)) throw new Error(code);
    const style=cleanTagStyle(value,code);
    if (style.color || style.icon) result[id]=style;
  }
  return result;
}
