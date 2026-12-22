Une carte du monde colorée selon le nombre d'individus nés dans chaque
pays : plus le pays est foncé, plus il y a de naissances.

## Comment le pays est trouvé

La naissance d'un individu ne renvoie qu'à un lieu, le pays est donc
déduit de ce lieu :

1. Le premier lieu de type **Pays** dans lequel se trouve le lieu de
   naissance (en suivant ses lieux englobants, jusqu'à cinq niveaux).
2. Sinon, le niveau le plus haut dans lequel se trouve le lieu de
   naissance.
3. Sinon, la dernière partie du nom du lieu après une virgule, comme dans
   « Lyon, Rhône, France ».

La carte reconnaît les noms de pays courants en anglais (« France »,
« United States »). Un lieu nommé dans une autre langue (« Allemagne ») ou
par un nom ancien (« Prussia ») n'est pas coloré, et n'est pas signalé non
plus : un pays absent de la carte porte peut-être simplement un autre nom.
Les individus dont le lieu de naissance n'a aucun nom sont comptés comme
ignorés dans le titre de la carte.

## Qui est compté

Tous les individus dont un lieu de naissance est enregistré. Si un filtre
ou une recherche est appliqué à la liste des individus, seulement ces
individus.

Pour placer plus d'individus sur la carte, donnez à vos lieux une
hiérarchie (une ville dans un département dans un pays) et donnez à chaque
pays le type Pays.
