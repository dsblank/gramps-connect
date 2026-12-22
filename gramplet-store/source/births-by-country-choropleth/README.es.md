Un mapa del mundo coloreado según cuántas personas nacieron en cada país:
cuanto más oscuro el país, más nacimientos.

## Cómo se encuentra el país

El nacimiento de una persona solo señala un lugar, así que el país se
deduce de ese lugar:

1. El primer lugar de tipo **País** que contiene el lugar de nacimiento
   (a través de sus lugares contenedores, hasta cinco niveles).
2. Si no lo hay, el nivel más alto que contiene el lugar de nacimiento.
3. Si tampoco, la última parte del nombre del lugar tras una coma, como en
   «Lyon, Rhône, France».

El mapa reconoce los nombres habituales de los países en inglés
(«France», «United States»). Un lugar con el nombre en otro idioma
(«España») o con un nombre antiguo («Prussia») no se colorea, y tampoco
se avisa de ello, así que un país que falta en el mapa puede tener
simplemente otro nombre. Las personas cuyo lugar de nacimiento no tiene
ningún nombre se cuentan como omitidas en el título del mapa.

## A quién se cuenta

A todas las personas con un lugar de nacimiento registrado. Si la lista de
personas tiene aplicado un filtro o una búsqueda, solo a esas personas.

Para que aparezcan más personas en el mapa, dé a sus lugares una jerarquía
(una localidad dentro de una provincia dentro de un país) y ponga a cada
país el tipo País.
