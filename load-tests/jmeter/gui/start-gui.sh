#!/bin/sh
# GUI JMeter affichée dans le navigateur : http://localhost:6080/vnc.html
#
# Chaîne d'affichage, de l'écran au navigateur :
#   Xvfb (écran virtuel :0) -> fluxbox (fenêtres) -> x11vnc (VNC, port 5900, interne)
#   -> websockify + noVNC (HTTP/WebSocket, port 6080, publié sur 127.0.0.1 seulement)
#
# Variables : PLAN (smoke | ramp-up | spike, défaut smoke), RESOLUTION (défaut 1600x900).
set -e
export DISPLAY=:0

# Lance un composant en arrière-plan ; son journal va dans /tmp/<nom>.log
demarrer() {
  nom=$1; shift
  "$@" >"/tmp/$nom.log" 2>&1 &
  echo $! >"/tmp/$nom.pid"
}

demarrer xvfb Xvfb :0 -screen 0 "${RESOLUTION:-1600x900}x24" -nolisten tcp -ac
i=0
while [ ! -e /tmp/.X11-unix/X0 ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done

demarrer fluxbox fluxbox
# -localhost : le VNC (sans mot de passe) n'est joignable que depuis le conteneur ;
# seul noVNC est exposé, et le compose ne le publie que sur 127.0.0.1.
demarrer x11vnc x11vnc -display :0 -localhost -nopw -forever -shared -rfbport 5900
demarrer novnc /opt/websockify/run --web /opt/novnc 6080 localhost:5900

# Un composant mort au démarrage ne doit pas laisser un conteneur "Up" au port muet.
sleep 2
for nom in xvfb fluxbox x11vnc novnc; do
  if ! kill -0 "$(cat /tmp/$nom.pid)" 2>/dev/null; then
    echo "Échec au démarrage de $nom :" >&2
    cat "/tmp/$nom.log" >&2
    exit 1
  fi
done

echo "GUI JMeter : http://localhost:6080/vnc.html?autoconnect=true&resize=scale  (plan ${PLAN:-smoke})"

# Même règle que docker-entrypoint.sh : un plan enregistré depuis la GUI appartient
# à l'utilisateur de la machine hôte (gosu : équivalent Ubuntu de su-exec, même syntaxe).
# Mêmes propriétés que le mode ligne de commande (-q user.properties) ; cible sut-api,
# comme run.sh / run.ps1. Fermer JMeter arrête le conteneur.
proprietaire="$(stat -c '%u:%g' /tests 2>/dev/null || echo 0:0)"
export JVM_ARGS="-Duser.home=${HOME} ${JVM_ARGS:-}"
exec gosu "$proprietaire" jmeter -q user.properties -Jhost=sut-api -Jport=3000 \
  -j /tmp/jmeter-gui.log -t "plans/${PLAN:-smoke}.jmx"
