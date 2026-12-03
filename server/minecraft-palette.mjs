// Approximate average face colours of ordinary Java blocks; no resource pack is required.
export const minecraftPalette=[
 ['stone',[125,125,125]],['white_concrete',[207,213,214]],['light_gray_concrete',[125,125,115]],['gray_concrete',[54,57,61]],['black_concrete',[8,10,15]],
 ['brown_concrete',[96,59,31]],['red_concrete',[142,32,32]],['orange_concrete',[224,97,0]],['yellow_concrete',[241,175,21]],['lime_concrete',[94,168,24]],
 ['green_concrete',[73,91,36]],['cyan_concrete',[21,119,136]],['light_blue_concrete',[36,137,199]],['blue_concrete',[44,46,143]],['purple_concrete',[100,31,156]],
 ['magenta_concrete',[169,48,159]],['pink_concrete',[214,101,143]],['terracotta',[152,94,67]],['white_terracotta',[210,178,161]],['light_gray_terracotta',[135,107,98]],
 ['gray_terracotta',[57,42,35]],['black_terracotta',[37,23,16]],['brown_terracotta',[77,51,36]],['red_terracotta',[143,61,47]],['orange_terracotta',[162,84,38]],
 ['yellow_terracotta',[186,133,35]],['lime_terracotta',[103,117,52]],['green_terracotta',[76,83,42]],['cyan_terracotta',[86,91,91]],['blue_terracotta',[74,59,91]],
 ['granite',[149,103,86]],['diorite',[188,188,188]],['andesite',[136,136,136]],['sandstone',[216,203,155]],['bricks',[150,97,83]],['prismarine',[99,156,151]],['smooth_stone',[158,158,158]],
].map(([block,rgb])=>({block:'minecraft:'+block,rgb}))
export function blockForColor(rgb){let best=0,distance=Infinity;for(let i=0;i<minecraftPalette.length;i++){const c=minecraftPalette[i].rgb,d=(rgb[0]-c[0])**2+(rgb[1]-c[1])**2+(rgb[2]-c[2])**2;if(d<distance){best=i;distance=d}}return minecraftPalette[best].block}
