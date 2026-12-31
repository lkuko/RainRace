// Quantise illumination in linear light before the usual tone mapping and fog.
// Keep paint, coloured night lights and emissive LEDs separate from the bands.
// Thin grazing faces form an ink edge without a second outline draw per bike.
export function celLighting(fragment: string, rider = false) {
  return fragment.replace(
    '#include <opaque_fragment>',
    `
    vec3 lit = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
    vec3 weights = vec3(.24, .65, .11);
    float luminance = dot(lit, weights);
    float lightLevel = luminance / max(dot(diffuseColor.rgb, weights), .003);
    float blend = clamp(.45 * fwidth(lightLevel), .016, .075);
    float level = .68 + .24 * smoothstep(.28-blend,.28+blend,lightLevel)
                       + .31 * smoothstep(.57-blend,.57+blend,lightLevel)
                       + .12 * smoothstep(.88-blend,.88+blend,lightLevel);
    vec3 shaded = lit * level;
    ${rider ? `
      // A warm fill under the ink contours keeps the silhouette readable
      // against the burst without washing out the dark panels or tyres.
      float key = smoothstep(-.15,.19,dot(normal,vec3(-.36,.82,.43)));
      shaded += bounce * (.45 + .55 * key) * (diffuseColor.rgb * vec3(.62,.53,.42) + vec3(.009,.008,.006));
    ` : ''}
    vec3 glint = reflectedLight.directSpecular;
    float shine = smoothstep(.045,.062, dot(glint, weights));
    shaded += glint * (.33 + .92 * shine);
    float edge = abs(dot(normal,normalize(vViewPosition)));
    float width = clamp(fwidth(edge) * .42, .016, .11);
    float ink = 1. - smoothstep(.27-width, .27+width, edge);
    vec3 tint = mix(vec3(.003,.004,.007),vec3(.008,.009,.014),min(lightLevel,1.));
    outgoingLight = mix(shaded,tint,ink*.93) + totalEmissiveRadiance;
    #include <opaque_fragment>
  `,
  );
}
