# V.i.p Night Service, « Le Littoral » (démonstration)

Site d'un service de livraison de nuit à Fréjus et Saint-Raphaël, dont le décor est **la vraie côte recréée en 3D** : le défilement suit 34 km de route, de Sainte-Maxime à Agay.

> **Version de démonstration.** La commande en ligne et le paiement ont été retirés, et les coordonnées sont fictives : rien ne peut être commandé ici.

<img src="media/apercu.gif" width="320" alt="Aperçu animé du site sur téléphone : Saint-Raphaël de nuit en 3D avec sa grande roue, puis la côte au coucher du soleil">

**[Télécharger la vidéo complète](https://github.com/Lilduck6/vip-night-littoral-demo/raw/main/media/visite.mp4)** (21 secondes, format vertical, avec musique, 2 Mo)

## Ce que montre la vidéo

1. Saint-Raphaël de nuit, la grande roue qui tourne.
2. L'accueil du service : « La nuit, livrée chez vous ».
3. La descente de la côte : Saint-Aygulf, Fréjus-Plage, Saint-Raphaël, Boulouris, Le Dramont.
4. L'arrivée à l'aube et la signature.

## Technique

- **WebGL2 sans aucune bibliothèque** : terrain, bâtiments, eau, reflets et halos écrits à la main.
- Données réelles préparées à l'avance : relief et bâtiments de l'IGN, tracé de la route et repères d'OpenStreetMap.
- Les villes sont chargées au fil du trajet, la géométrie est calculée hors du fil principal.
- HTML, CSS et JavaScript, sans framework ni étape de construction.
- Si la 3D n'est pas disponible, ou en mouvement réduit, le site garde une présentation sans décor animé.

## Lancer le site chez soi

Il faut [Node.js](https://nodejs.org). Aucune dépendance à installer.

```
git clone https://github.com/Lilduck6/vip-night-littoral-demo.git
cd vip-night-littoral-demo
npm run serveur
```

Puis ouvrir <http://localhost:8933>.

## Crédits et droits

- Relief, bâtiments et photos aériennes : © IGN (Licence Ouverte Etalab 2.0).
- Routes et repères : © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
- Le nom, le catalogue et les photos de produits appartiennent à leurs propriétaires ; ils sont montrés ici pour présenter le travail de conception.

L'abus d'alcool est dangereux pour la santé, à consommer avec modération. Vente interdite aux mineurs.

## Auteur

Conçu et développé par Alexandre Ducret. [Voir les autres projets](https://github.com/Lilduck6).
