#!/bin/sh
# Point d'entrée du conteneur JMeter (mode ligne de commande).
#
# Lance JMeter sous l'identité du PROPRIÉTAIRE du dossier monté sur /tests :
#  - Linux (poste ou CI) : résultats et rapports appartiennent à l'utilisateur
#    de la machine hôte, pas à root -> supprimables sans sudo ;
#  - Docker Desktop (Windows, macOS) : le montage est vu comme appartenant à root
#    ou à l'utilisateur, le comportement est inchangé.
set -e

proprietaire="$(stat -c '%u:%g' /tests 2>/dev/null || echo 0:0)"

# Mémoire de la JVM (Mo) : JVM_XMN, JVM_XMS, JVM_XMX (noms hérités de l'ancienne image de base
# justb4/jmeter, conservés pour ne rien changer au docker-compose.yml).
# user.home : sans compte système pour cet UID, Java prendrait "?" comme dossier
# personnel et créerait un dossier "?" dans le dépôt.
export JVM_ARGS="-Duser.home=${HOME} -Xmn${JVM_XMN:-128}m -Xms${JVM_XMS:-512}m -Xmx${JVM_XMX:-1024}m ${JVM_ARGS:-}"

exec su-exec "$proprietaire" jmeter "$@"
