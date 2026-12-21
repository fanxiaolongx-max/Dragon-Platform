#include <libusb.h>
#include <stdio.h>
#include <string.h>

static const char *queries[] = {
    "AT+CGMM", "AT+CGMR", "AT+CGSN", "AT+CPIN?", "AT+COPS?",
    "AT+CEREG?", "AT+CGATT?", "AT+CSQ", "AT+CPSI?", "AT+CGDCONT?",
    "AT+CGACT?", "AT+CNMP?", "AT+CNBP?"
};

static int query(libusb_device_handle *device, unsigned char out,
                 unsigned char in, const char *command) {
    char request[64];
    char response[4096] = {0};
    int length = snprintf(request, sizeof(request), "%s\r", command);
    int sent = 0;
    int used = 0;
    int rc = libusb_bulk_transfer(device, out, (unsigned char *)request, length, &sent, 1000);
    const char *status = "write_error";
    if (!rc && sent == length) {
        status = "timeout";
        for (int i = 0; i < 8; i++) {
            int received = 0;
            rc = libusb_bulk_transfer(device, in, (unsigned char *)response + used, 256, &received, 500);
            used += received;
            if (strstr(response, "\nOK\r")) {
                status = "ok";
                break;
            }
            if (strstr(response, "\nERROR\r") ||
                ((strstr(response, "\n+CME ERROR:") || strstr(response, "\n+CMS ERROR:")) &&
                 used > 0 && (response[used - 1] == '\r' || response[used - 1] == '\n'))) {
                status = "error";
                break;
            }
            if (rc && rc != LIBUSB_ERROR_TIMEOUT) {
                status = "read_error";
                break;
            }
        }
    }
    printf("BEGIN %s\n%s\nEND %s\n", command, response, status);
    fflush(stdout);
    if (strcmp(status, "ok") == 0) return 1;
    if (strcmp(status, "error") == 0) return 0;
    return -1;
}

static int read_port(libusb_device_handle *device, const struct libusb_interface_descriptor *port) {
    unsigned char in = 0;
    unsigned char out = 0;
    int number = port->bInterfaceNumber;
    for (int i = 0; i < port->bNumEndpoints; i++) {
        const struct libusb_endpoint_descriptor *endpoint = &port->endpoint[i];
        if ((endpoint->bmAttributes & LIBUSB_TRANSFER_TYPE_MASK) != LIBUSB_TRANSFER_TYPE_BULK) continue;
        if (endpoint->bEndpointAddress & LIBUSB_ENDPOINT_IN) in = endpoint->bEndpointAddress;
        else out = endpoint->bEndpointAddress;
    }
    if (!in || !out) return 0;
    int rc = libusb_claim_interface(device, number);
    if (rc) {
        printf("PORT_ERROR %d %s\n", number, libusb_error_name(rc));
        return 0;
    }
    int ready = query(device, out, in, "AT") == 1;
    if (ready) {
        printf("PORT %d\n", number);
        for (size_t i = 0; i < sizeof(queries) / sizeof(queries[0]); i++) {
            // A late reply after a timeout could be mistaken for the next command's reply.
            if (query(device, out, in, queries[i]) < 0) break;
        }
    }
    libusb_release_interface(device, number);
    return ready;
}

int main(void) {
    libusb_context *context = NULL;
    int rc = libusb_init(&context);
    if (rc) {
        printf("ERROR %s\n", libusb_error_name(rc));
        return 1;
    }
    libusb_device **devices = NULL;
    ssize_t count = libusb_get_device_list(context, &devices);
    libusb_device *modem = NULL;
    int matches = 0;
    for (ssize_t i = 0; i < count; i++) {
        struct libusb_device_descriptor descriptor;
        if (!libusb_get_device_descriptor(devices[i], &descriptor) &&
            descriptor.idVendor == 0x1e0e && descriptor.idProduct == 0x9011) {
            modem = devices[i];
            matches++;
        }
    }
    if (count < 0) printf("ERROR %s\n", libusb_error_name((int)count));
    else if (!matches) puts("ERROR disconnected");
    else if (matches > 1) puts("ERROR multiple_devices");
    else {
        puts("DEVICE");
        libusb_device_handle *handle = NULL;
        rc = libusb_open(modem, &handle);
        if (rc) printf("ERROR %s\n", libusb_error_name(rc));
        else {
            struct libusb_config_descriptor *config = NULL;
            rc = libusb_get_active_config_descriptor(modem, &config);
            if (rc) printf("ERROR %s\n", libusb_error_name(rc));
            else {
                int ready = 0;
                for (int i = 0; i < config->bNumInterfaces && !ready; i++) {
                    const struct libusb_interface_descriptor *port = &config->interface[i].altsetting[0];
                    if (port->bInterfaceNumber == 4 || port->bInterfaceNumber == 5) {
                        ready = read_port(handle, port);
                    }
                }
                if (!ready) puts("ERROR at_unavailable");
                libusb_free_config_descriptor(config);
            }
            libusb_close(handle);
        }
    }
    if (devices) libusb_free_device_list(devices, 1);
    libusb_exit(context);
    return 0;
}
