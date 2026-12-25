import { ancestorSlots, type Family } from '../../../shared/family';

export function createCharts(main:Family) {
  const people=new Set(main.people.map(p=>p.id));
  return [
  { id: 'leontine', title: 'Wijngaards family', label: 'Léontine Wijngaards' },
  { id: 'quentin', title: 'Quentin’s family', label: 'Quentin Wijngaards' },
  { id: 'sandrine', title: 'Sandrine’s family', label: 'Sandrine Barret' },
  { id: 'nicole', title: 'Nicole’s family', label: 'Nicole Garde · family' },
  { id: 'carel43', title: 'Carel · 1943', label: 'Carel Wijngaards · 1943' },
  { id: 'carel', title: 'Carel · 1915', label: 'Carel Joseph Wijngaards · 1915' },
  { id: 'agatha', title: 'Van Berkum', label: 'Agatha van Berkum' },
  { id: 'java-john', title: 'John’s family', label: 'John Wijngaards · Java' },
  { id: 'yann', title: 'Laniray · Brittany', label: 'Yann Laniray · Brittany' },
].filter(c=>people.has(c.id) && (c.id!=='nicole' || main.artifacts.some(a=>a.id==='nic-seven'))).map(c => {
  const tree = { ...main, rootId: c.id };
  return {...c, tree, members: new Set([...ancestorSlots(tree,0).values()].map(s => s.person?.id))};
});

}
export function chartOf(charts: ReturnType<typeof createCharts>, id:string, active?:string|null) {
  return charts.find(c=>c.id === active && c.members.has(id)) ?? charts.find(c=>c.members.has(id));
}
export const aliases:Record<string,string> = {
  jacqueline:'Lili', sandrine:'Barret', jocelyne:'Barret', claudine:'Bogard',
  'lan-jy':'Pirtou', 'lan-joseph':'Pirtou', 'lan-yvonne':'Querré', 'lan-fg':'Goorin',
  'camillef':'Gény', 'camillefm':'Gény', 'eugenie':'Marguerite', 'fr-alb':'Lourensot', 'marc':'René',
  nicole:'Garde Garbe', 'garde-f':'Garde Garbe', 'garde-m':'Garde Garbe', carel43:'Karl C J', frida:'Werner W A M', hans:'Werner', third:'H J Wijngaards',
  carel68:'Careltje', cendrine:'Laniray', christelle:'Soulet', 'java-john':'John Hans Java', 'java-dietze':'Dietze Dien Dientje Java',
  'java-niek':'Niek Java', 'java-truus':'Truus', 'java-aloys':'Aloys Java', 'java-rika':'Rika',
  'java-carel':'Java', 'java-niekjr':'Niek Junior Java',
  pablo:'Wijngaards', carelyoung:'Wijngaards', abiline:'Soulet', odon:'Soulet', emilie:'Soulet', claire:'Soulet',
  'nl-janerkens':'Joannes Erkes Johannes Erkens', 'nl-hermina':'Harmina Willemsen', 'vh-bij':'Byfke Bieuwke Jans Helder',
  'erk-ste':'Steven Erkens', 'erk-vo':'Theodora Dorothea Voest', 'vh-al':'Aloysius van Hoesel',
  'wv-jozef':'Jozef Mattheus Wijngaards', 'nl-brandhof':'Gerdina Gerardina Brandhof',
  mf:'Garde', gerard:'Garde', 'garde-alain':'Garde'
};
