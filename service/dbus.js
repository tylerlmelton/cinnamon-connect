'use strict';

var BUS_NAME = 'org.cinnamon.Connect';
var OBJECT_PATH = '/org/cinnamon/Connect';
var SERVICE_IFACE_NAME = 'org.cinnamon.Connect.Service';
var DEVICE_IFACE_NAME = 'org.cinnamon.Connect.Device';

var SERVICE_IFACE_XML = `
<node>
  <interface name="${SERVICE_IFACE_NAME}">
    <method name="OpenSettings"/>
    <method name="OpenDeviceSettings">
      <arg name="deviceId" type="s" direction="in"/>
    </method>
  </interface>
</node>
`;

var DEVICE_IFACE_XML = `
<node>
  <interface name="${DEVICE_IFACE_NAME}">
    <property name="Id" type="s" access="read"/>
    <property name="Name" type="s" access="read"/>
    <property name="Type" type="s" access="read"/>
    <property name="Connected" type="b" access="read"/>
    <property name="Paired" type="b" access="read"/>
    <property name="BatteryCharge" type="i" access="read"/>
    <property name="BatteryCharging" type="b" access="read"/>

    <method name="Ping">
      <arg name="message" type="s" direction="in"/>
    </method>
    <method name="Ring"/>
    <method name="Pair"/>
    <method name="Unpair"/>
    <method name="SendFile">
      <arg name="uri" type="s" direction="in"/>
    </method>
    <method name="SendUrl">
      <arg name="url" type="s" direction="in"/>
    </method>
    <method name="BrowseFiles"/>
    <method name="SendSms">
      <arg name="phoneNumber" type="s" direction="in"/>
      <arg name="message" type="s" direction="in"/>
    </method>
    <method name="OpenSmsWindow"/>

    <signal name="PingReceived">
      <arg name="message" type="s"/>
    </signal>
    <signal name="FileReceived">
      <arg name="filePath" type="s"/>
    </signal>
  </interface>
</node>
`;

function deviceObjectPath(deviceId) {
    const safeId = deviceId.replace(/[^A-Za-z0-9_]/g, '_');
    return `${OBJECT_PATH}/Device/${safeId}`;
}
