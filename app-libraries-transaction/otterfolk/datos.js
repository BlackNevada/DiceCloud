// Datos de la raza Otterfolk, tomados de las dos páginas del PDF (contenido de fans NO oficial).
// Los textos de los rasgos son RESÚMENES propios de las reglas, no el texto original. Si quieres el
// texto exacto, pégalo desde tu PDF en el campo `texto` correspondiente.
//
// Qué se modela como mecánica (nodos de efecto/competencia/resistencia) y qué queda solo como texto:
//   · Mecánica:   bonos de característica, competencia en Survival, idiomas, resistencia al frío, +5 ft de velocidad.
//   · Solo texto: edad, alineamiento, tamaño, velocidad base, visión en la oscuridad, respiración/nado,
//                 garras, Ayuda como acción adicional, CA sin armadura, agarres/terreno difícil, descanso.
//                 (Cuando veas cómo modelan esto las librerías actuales, se pasa a mecánica.)
module.exports = {
  libreria: 'Otterfolk and other races',
  creditos: 'Otterfolk: creado por Hicks (r/DnDHomebrew), con ayuda de la comunidad del servidor Discord of Many Things. Arte de Butter Otter y Silvija Stroncikaite. Contenido de fans no oficial.',

  razas: [
    {
      nombre: 'Otterfolk',
      etiquetaSubraza: 'otterfolkSubrace',
      bonos: [{ stat: 'charisma', valor: 2 }],

      rasgos: [
        { nombre: 'Age', texto: 'Otterfolk mature quickly, at around 5 or 6 years old, but rarely live longer than a century.' },
        { nombre: 'Alignment', texto: 'Naturally good and devoted to family and community, with a chaotic streak: they love pranks and tricks.' },
        { nombre: 'Size', texto: 'About 3 to 4 feet tall and 40 to 80 pounds. Your size is Small.' },
        { nombre: 'Speed', texto: 'Your base walking speed is 30 feet.' },
        { nombre: 'Darkvision', texto: 'You see in dim light within 60 feet as if it were bright light, and in darkness as if it were dim light. In darkness you can only see shades of gray.' },
        { nombre: 'Creature of the Water', texto: 'You can hold your breath for up to an hour. You have a swimming speed equal to your base walking speed, and you see up to 30 feet in murky water as if it were clear.' },
        { nombre: 'Claws', texto: 'Your claws are natural weapons for unarmed strikes. A hit with them deals slashing damage equal to 1d4 + your Strength modifier instead of the usual bludgeoning damage.' },
        { nombre: 'Innate Voyager', texto: 'You are proficient in the Survival skill.' },
        { nombre: 'Languages', texto: 'You can speak, read and write Common and Otteren, a language that grew out of the squeaks, clicks and other sounds of ancestral Otterfolk.' },
        { nombre: 'Part of the Family', texto: 'You can take the Help action as a bonus action, and its range increases to 10 feet.' },
      ],

      competencias: [
        { nombre: 'Survival', stat: 'survival' },
        { nombre: 'Common', stat: 'commonLanguage' },
        { nombre: 'Otteren', stat: 'otterenLanguage' },
      ],
      idiomasNuevos: [{ nombre: 'Otteren', variableName: 'otterenLanguage' }],

      subrazas: [
        {
          nombre: 'Sea Otter',
          bonos: [{ stat: 'constitution', valor: 1 }],
          rasgos: [
            { nombre: 'Dense Fur', texto: 'While you wear no armor, your AC is 12 + your Dexterity modifier. You can still add the bonus from a shield.' },
            { nombre: 'Insulated Coat', texto: 'You have resistance to cold damage.' },
          ],
          resistencias: [{ nombre: 'Resistance: Cold', tipo: 'cold' }],
        },
        {
          nombre: 'River Otter',
          bonos: [{ stat: 'dexterity', valor: 1 }],
          rasgos: [
            { nombre: 'Hard to Pin Down', texto: 'Creatures have disadvantage on grapple checks against you, and you can ignore nonmagical difficult terrain.' },
            { nombre: 'Swift Foot', texto: 'Your movement speed increases by 5 feet.' },
            { nombre: 'Slice of Home', texto: 'When you and any creatures of your choice finish a short or long rest, those creatures regain hit points equal to your Charisma modifier, as you make the area cozier.' },
          ],
          efectos: [{ nombre: 'Swift Foot: +5 ft', stat: 'speed', operacion: 'add', valor: 5 }],
        },
      ],
    },
  ],
};
