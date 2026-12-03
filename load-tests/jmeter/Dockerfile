# Image JMeter 5.5 + plugin "Custom Thread Groups" (Ultimate Thread Group)
# -> nécessaire pour reproduire les "stages" k6 (montée ET descente progressive des VU)
FROM justb4/jmeter:5.5

ARG MAVEN=https://repo1.maven.org/maven2/kg/apc
RUN curl -fsSL -o ${JMETER_HOME}/lib/ext/jmeter-plugins-casutg-2.10.jar \
        ${MAVEN}/jmeter-plugins-casutg/2.10/jmeter-plugins-casutg-2.10.jar \
 && curl -fsSL -o ${JMETER_HOME}/lib/jmeter-plugins-cmn-jmeter-0.7.jar \
        ${MAVEN}/jmeter-plugins-cmn-jmeter/0.7/jmeter-plugins-cmn-jmeter-0.7.jar
